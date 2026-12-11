"""Assistant chat against a scripted fake model: stream, tools, scoping and errors."""

import copy
import json
from collections.abc import AsyncGenerator, Callable
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy.orm import Session, sessionmaker

from split_ranch.assistant.model import RoundEnd, RoundEvent, TextDelta, UpstreamError
from tests.conftest import FrozenClock, TestUser
from tests.integration.helpers import House, add_expense, make_house, ok

# tests/integration/test_assistant.py -> parents[4] is the repository root.
CHART_FIXTURE = (
    Path(__file__).resolve().parents[4]
    / "apps"
    / "mobile"
    / "src"
    / "features"
    / "assistant"
    / "fixtures"
    / "chart.json"
)


class FakeModel:
    """Plays one scripted list of events per round and records what each round got."""

    model = "fake-model"

    def __init__(self, *rounds: list[RoundEvent | Exception]) -> None:
        self.rounds = list(rounds)
        self.calls: list[dict[str, Any]] = []

    async def stream_round(
        self,
        *,
        system: list[dict[str, Any]],
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
    ) -> AsyncGenerator[RoundEvent, None]:
        self.calls.append({"system": system, "messages": copy.deepcopy(messages), "tools": tools})
        for event in self.rounds.pop(0):
            if isinstance(event, Exception):
                raise event
            yield event


def text(t: str) -> dict[str, Any]:
    return {"type": "text", "text": t}


def tool_use(tool_id: str, name: str, args: dict[str, Any]) -> dict[str, Any]:
    return {"type": "tool_use", "id": tool_id, "name": name, "input": args}


def answer(t: str) -> list[RoundEvent | Exception]:
    return [TextDelta(0, t), RoundEnd([text(t)], "end_turn")]


def calls_tools(*uses: dict[str, Any]) -> list[RoundEvent | Exception]:
    content = [{"type": "thinking", "thinking": "", "signature": "sig"}, *uses]
    return [RoundEnd(content, "tool_use")]


@pytest.fixture
def house(
    client: TestClient, make_user: Callable[[str], TestUser], frozen_clock: FrozenClock
) -> House:
    frozen_clock.set(datetime(2026, 3, 25, 12, tzinfo=UTC))
    return make_house(client, make_user, ("Juli", "Franco"))


@pytest.fixture
def use_model(app: FastAPI, db_session: Session) -> Callable[[FakeModel], FakeModel]:
    # Tool calls open their own sessions: give them the test's connection (its outer
    # transaction holds the house) instead of new ones on the engine.
    app.state.session_factory = sessionmaker(
        bind=db_session.connection(),
        join_transaction_mode="create_savepoint",
        expire_on_commit=False,
    )

    def install(model: FakeModel) -> FakeModel:
        app.state.assistant_model = model
        return model

    return install


def ask(client: TestClient, house: House, *texts: str, who: str = "Juli", **extra: Any) -> Any:
    messages = [
        {"id": str(i), "role": "user" if i % 2 == 0 else "assistant", "parts": [text(t)]}
        for i, t in enumerate(texts)
    ]
    return client.post(
        house.url("/assistant/messages"),
        json={"id": "chat", "messages": messages, "trigger": "submit-message", **extra},
        headers=house.h(who),
    )


def chunks(response: Any) -> list[Any]:
    assert response.status_code == 200, response.text
    frames = [f for f in response.text.split("\n\n") if f]
    assert all(f.startswith("data: ") for f in frames)
    assert frames[-1] == "data: [DONE]"
    return [json.loads(f[6:]) for f in frames[:-1]]


def types(parts: list[Any]) -> list[str]:
    return [p["type"] for p in parts]


def tool_results(model: FakeModel, round_index: int) -> list[dict[str, Any]]:
    last = model.calls[round_index]["messages"][-1]
    assert last["role"] == "user"
    return [
        {**r, "content": json.loads(r["content"])}
        for r in last["content"]
        if r["type"] == "tool_result"
    ]


def test_unavailable_without_a_model(client: TestClient, house: House) -> None:
    r = ask(client, house, "hola")
    assert r.status_code == 503 and r.json()["code"] == "assistant_unavailable"


def test_text_answer_streams_in_protocol(
    client: TestClient, house: House, use_model: Callable[[FakeModel], FakeModel]
) -> None:
    model = use_model(
        FakeModel(
            [TextDelta(0, "¡Ho"), TextDelta(0, "la!"), RoundEnd([text("¡Hola!")], "end_turn")]
        )
    )
    r = ask(client, house, "hola", locale="en")
    assert r.headers["content-type"].startswith("text/event-stream")
    assert r.headers["x-vercel-ai-ui-message-stream"] == "v1"
    assert r.headers["cache-control"] == "no-cache"
    parts = chunks(r)
    assert types(parts) == ["start", "text-start", "text-delta", "text-delta", "text-end", "finish"]
    assert "".join(p["delta"] for p in parts if p["type"] == "text-delta") == "¡Hola!"
    assert len({p["id"] for p in parts[1:5]}) == 1
    call = model.calls[0]
    assert call["messages"] == [{"role": "user", "content": [text("hola")]}]
    assert call["system"][0]["cache_control"] == {"type": "ephemeral"}
    context = json.loads(call["system"][1]["text"].split("\n", 1)[1])
    assert context["today"] == "2026-03-25" and context["app_language"] == "English"
    assert context["you_member_id"] == house.members["Juli"]
    assert {m["name"] for m in context["members"]} == {"Juli", "Franco"}
    assert {t["name"] for t in call["tools"]} == {
        "search_expenses",
        "get_expense",
        "spending_summary",
        "get_balance",
        "propose_expense",
    }


def test_context_marks_hidden_categories(
    client: TestClient, house: House, use_model: Callable[[FakeModel], FakeModel]
) -> None:
    transport = house.categories["Transport"]
    ok(
        client.patch(
            house.url(f"/categories/{transport}"), json={"hidden": True}, headers=house.h("Juli")
        )
    )
    model = use_model(FakeModel(answer("Vale.")))
    chunks(ask(client, house, "hola"))
    context = json.loads(model.calls[0]["system"][1]["text"].split("\n", 1)[1])
    # Still listed, so its expenses can be searched; marked, so it is not proposed.
    hidden = [c["name"] for c in context["categories"] if c.get("hidden")]
    assert hidden == ["Transport"]
    assert "Groceries" in {c["name"] for c in context["categories"]}


def test_summary_tool_sends_exact_totals_and_a_chart(
    client: TestClient, house: House, use_model: Callable[[FakeModel], FakeModel]
) -> None:
    add_expense(
        client, house, "Juli", amount=3000, payer="Juli", date="2026-01-10", category="Transport"
    )
    add_expense(
        client, house, "Juli", amount=1550, payer="Juli", date="2026-03-02", category="Transport"
    )
    add_expense(client, house, "Juli", amount=999, payer="Franco", date="2026-03-03")
    args = {
        "date_from": "2025-11-25",
        "date_to": "2026-03-25",
        "category_id": house.categories["Transport"],
        "mine": True,
        "group_by": "month",
        "chart_title": "Nafta por mes",
    }
    model = use_model(
        FakeModel(
            [TextDelta(0, "Miro."), *calls_tools(tool_use("t1", "spending_summary", args))],
            answer("Gastaste 22,75 €."),
        )
    )
    parts = chunks(ask(client, house, "¿cuánto gasté de nafta en los últimos 4 meses?"))
    assert types(parts) == [
        "start",
        "text-start",
        "text-delta",
        "text-end",
        "data-tool-status",
        "data-chart",
        "text-start",
        "text-delta",
        "text-end",
        "finish",
    ]
    assert parts[4]["transient"] is True and parts[4]["data"] == {"name": "spending_summary"}
    chart = parts[5]["data"]
    # Juli's half of each Transport expense, per month. The mobile tests parse the same file.
    assert chart == json.loads(CHART_FIXTURE.read_text(encoding="utf-8"))
    # Two different text parts (one per round).
    assert parts[1]["id"] != parts[6]["id"]
    # Round 2 got the assistant content unchanged (thinking included) and the result.
    second = model.calls[1]["messages"]
    assert second[1]["role"] == "assistant" and second[1]["content"][0]["type"] == "thinking"
    [result] = tool_results(model, 1)
    assert result["tool_use_id"] == "t1" and result["is_error"] is False
    assert result["content"]["total_cents"] == 2275 and result["content"]["count"] == 2
    assert result["content"]["chart_shown"] is True


def test_summary_with_one_group_is_not_drawn_but_keeps_its_totals(
    client: TestClient, house: House, use_model: Callable[[FakeModel], FakeModel]
) -> None:
    add_expense(
        client, house, "Juli", amount=3000, payer="Juli", date="2026-01-10", category="Transport"
    )
    args = {
        "category_id": house.categories["Transport"],
        "group_by": "category",
        "chart_title": "Nafta",
    }
    model = use_model(
        FakeModel(calls_tools(tool_use("t1", "spending_summary", args)), answer("30 €."))
    )
    parts = chunks(ask(client, house, "¿cuánto de nafta?"))
    # The part still travels (the app keeps it and sends it back with its totals); the app
    # does not draw a one-slice pie, and the model is told so.
    [chart] = [p for p in parts if p["type"] == "data-chart"]
    assert len(chart["data"]["slices"]) == 1 and chart["data"]["totalCents"] == 3000
    [result] = tool_results(model, 1)
    assert result["content"]["chart_shown"] is False


def test_search_balance_and_scoping(
    client: TestClient,
    house: House,
    make_user: Callable[[str], TestUser],
    use_model: Callable[[FakeModel], FakeModel],
) -> None:
    mine = add_expense(
        client, house, "Juli", amount=4500, payer="Juli", date="2026-03-24", description="Luz"
    )
    other = make_house(client, make_user, ("Eva",))
    theirs = add_expense(client, other, "Eva", amount=100, payer="Eva", date="2026-03-24")
    model = use_model(
        FakeModel(
            calls_tools(
                tool_use("a", "search_expenses", {"q": "luz"}),
                tool_use("b", "get_expense", {"expense_id": theirs["id"]}),
                tool_use("c", "get_expense", {"expense_id": mine["id"]}),
                tool_use("d", "get_balance", {}),
            ),
            answer("Listo."),
        )
    )
    chunks(ask(client, house, "¿quién pagó la luz?"))
    found, foreign, own, bal = tool_results(model, 1)
    assert found["content"]["expenses"] == [
        {
            "id": mine["id"],
            "date": "2026-03-24",
            "description": "Luz",
            "amount_cents": 4500,
            "category": None,
            "payer": "Juli",
            "split_type": "equal",
            "shares": [{"member": "Juli", "cents": 2250}, {"member": "Franco", "cents": 2250}],
        }
    ]
    # Another group's expense does not exist for this caller.
    assert foreign["is_error"] is True and foreign["content"]["error"] == "not_found"
    assert own["is_error"] is False and own["content"]["notes"] is None
    assert bal["content"]["suggested_payments"] == [{"from": "Franco", "to": "Juli", "cents": 2250}]


def test_invalid_tool_input_goes_back_as_an_error(
    client: TestClient, house: House, use_model: Callable[[FakeModel], FakeModel]
) -> None:
    model = use_model(
        FakeModel(
            calls_tools(
                tool_use("a", "spending_summary", {"group_by": "year", "chart_title": "x"}),
                tool_use("b", "search_expenses", {"group_id": house.id}),
                tool_use("c", "delete_expense", {}),
            ),
            answer("Perdón."),
        )
    )
    parts = chunks(ask(client, house, "hola"))
    assert "data-chart" not in types(parts) and types(parts)[-1] == "finish"
    bad_enum, extra_field, unknown = tool_results(model, 1)
    assert bad_enum["is_error"] and bad_enum["content"]["error"] == "invalid_input"
    assert extra_field["is_error"] and extra_field["content"]["error"] == "invalid_input"
    assert unknown["is_error"] and unknown["content"]["error"] == "unknown_tool"


def test_refusal_and_max_tokens_end_with_an_error_code(
    client: TestClient, house: House, use_model: Callable[[FakeModel], FakeModel]
) -> None:
    use_model(FakeModel([RoundEnd([], "refusal")]))
    parts = chunks(ask(client, house, "hola"))
    assert parts[-1] == {"type": "error", "errorText": "assistant_refused"}
    use_model(FakeModel([TextDelta(0, "Gastaste"), RoundEnd([text("Gastaste")], "max_tokens")]))
    parts = chunks(ask(client, house, "hola"))
    assert types(parts) == ["start", "text-start", "text-delta", "text-end", "error"]
    assert parts[-1]["errorText"] == "assistant_incomplete"


def test_round_cap(
    client: TestClient,
    house: House,
    use_model: Callable[[FakeModel], FakeModel],
    app: FastAPI,
) -> None:
    app.state.settings.ai_max_tool_rounds = 2
    try:
        model = use_model(
            FakeModel(
                calls_tools(tool_use("a", "get_balance", {})),
                calls_tools(tool_use("b", "get_balance", {})),
            )
        )
        parts = chunks(ask(client, house, "hola"))
    finally:
        app.state.settings.ai_max_tool_rounds = 6
    assert len(model.calls) == 2
    # The last round's tools are not run: nothing could read their results.
    assert types(parts).count("data-tool-status") == 1
    assert parts[-1]["errorText"] == "assistant_incomplete"


def test_upstream_errors(
    client: TestClient, house: House, use_model: Callable[[FakeModel], FakeModel]
) -> None:
    use_model(FakeModel([UpstreamError("APIConnectionError")]))
    r = ask(client, house, "hola")
    assert r.status_code == 502 and r.json()["code"] == "assistant_upstream_error"
    use_model(
        FakeModel(calls_tools(tool_use("a", "get_balance", {})), [UpstreamError("Overloaded")])
    )
    parts = chunks(ask(client, house, "hola"))
    assert types(parts) == ["start", "data-tool-status", "error"]
    assert parts[-1]["errorText"] == "assistant_upstream_error"


def test_body_limits_and_membership(
    client: TestClient,
    house: House,
    make_user: Callable[[str], TestUser],
    use_model: Callable[[FakeModel], FakeModel],
) -> None:
    use_model(FakeModel())
    r = ask(client, house, "x" * 2001)
    assert r.status_code == 422 and r.json()["code"] == "invalid_request"
    r = ask(client, house, "hola", locale="fr")
    assert r.status_code == 422
    outsider = make_user("Mallory")
    r = client.post(
        house.url("/assistant/messages"),
        json={"messages": [{"role": "user", "parts": [text("hola")]}]},
        headers=outsider.headers,
    )
    assert r.status_code == 404
    ok(client.get(house.url(), headers=house.h("Juli")))


# The same example the mobile tests parse: the API must send exactly these fields.
PROPOSAL_FIXTURE = CHART_FIXTURE.with_name("proposal.json")


def test_proposal_previews_the_split_and_confirming_saves_it_once(
    client: TestClient, house: House, use_model: Callable[[FakeModel], FakeModel]
) -> None:
    args = {
        "description": "Luz",
        "amount_cents": 4550,
        "expense_date": "2026-03-24",
        "payer_member_id": house.members["Juli"],
    }
    model = use_model(
        FakeModel(
            calls_tools(tool_use("t1", "propose_expense", args)),
            answer("Listo para confirmar."),
        )
    )
    parts = chunks(ask(client, house, "ayer pagué 45,50 de luz", source="ai_voice"))
    assert types(parts) == [
        "start",
        "data-tool-status",
        "data-expense-proposal",
        "text-start",
        "text-delta",
        "text-end",
        "finish",
    ]
    proposal = parts[2]["data"]
    fixture = json.loads(PROPOSAL_FIXTURE.read_text(encoding="utf-8"))
    assert set(proposal) == set(fixture)
    assert parts[2]["id"] == proposal["id"]
    both = [house.members["Juli"], house.members["Franco"]]
    # The group's rule (equal between everyone) comes back as an explicit spec.
    assert proposal["split"] == {
        "split_type": "equal",
        "shares": [{"member_id": m} for m in both],
    }
    assert proposal["shares"] == [{"memberId": m, "cents": 2275} for m in both]
    assert proposal["source"] == "ai_voice"
    assert proposal["categoryId"] is None
    assert proposal["replaces"] is None
    [result] = tool_results(model, 1)
    assert result["content"]["saved"] is False
    assert result["content"]["proposal_id"] == proposal["id"]
    assert result["content"]["shares"] == [
        {"member": "Juli", "cents": 2275},
        {"member": "Franco", "cents": 2275},
    ]
    # Nothing is saved until the app posts the proposal.
    assert ok(client.get(house.url("/expenses"), headers=house.h("Juli")))["items"] == []

    body = {
        "id": proposal["id"],
        "description": proposal["description"],
        "amount_cents": proposal["amountCents"],
        "expense_date": proposal["expenseDate"],
        "payer_member_id": proposal["payerMemberId"],
        "category_id": proposal["categoryId"],
        "split": proposal["split"],
        "source": proposal["source"],
    }
    created = ok(client.post(house.url("/expenses"), json=body, headers=house.h("Juli")), 201)
    assert created["id"] == proposal["id"] and created["source"] == "ai_voice"
    assert [s["amount_cents"] for s in created["shares"]] == [2275, 2275]
    # Confirming again (a double tap, a retry) does not save a second expense.
    again = client.post(house.url("/expenses"), json=body, headers=house.h("Juli"))
    assert again.status_code == 200 and again.json()["id"] == proposal["id"]


def test_proposal_with_an_explicit_split(
    client: TestClient, house: House, use_model: Callable[[FakeModel], FakeModel]
) -> None:
    args = {
        "description": "Cena",
        "amount_cents": 3000,
        "expense_date": "2026-03-25",
        "payer_member_id": house.members["Juli"],
        "split": {"split_type": "single", "shares": [{"member_id": house.members["Franco"]}]},
    }
    use_model(FakeModel(calls_tools(tool_use("t1", "propose_expense", args)), answer("Ok.")))
    parts = chunks(ask(client, house, "pagué la cena de Franco, 30"))
    proposal = next(p for p in parts if p["type"] == "data-expense-proposal")["data"]
    assert proposal["split"] == {
        "split_type": "single",
        "shares": [{"member_id": house.members["Franco"]}],
    }
    assert proposal["shares"] == [{"memberId": house.members["Franco"], "cents": 3000}]
    assert proposal["source"] == "ai_text"


def test_a_correction_names_the_proposal_it_replaces(
    client: TestClient, house: House, use_model: Callable[[FakeModel], FakeModel]
) -> None:
    old_id = "5b0f3f9e-7d1c-4a43-9a51-0c2f1e9d8a10"
    args = {
        "description": "Luz",
        "amount_cents": 5000,
        "expense_date": "2026-03-24",
        "payer_member_id": house.members["Juli"],
        "replaces_proposal_id": old_id,
    }
    use_model(FakeModel(calls_tools(tool_use("t1", "propose_expense", args)), answer("Ok.")))
    parts = chunks(ask(client, house, "no, eran 50"))
    proposal = next(p for p in parts if p["type"] == "data-expense-proposal")["data"]
    assert proposal["replaces"] == old_id and proposal["id"] != old_id
    assert proposal["amountCents"] == 5000


def test_proposal_errors_go_back_to_the_model(
    client: TestClient, house: House, use_model: Callable[[FakeModel], FakeModel]
) -> None:
    ok(client.patch(house.url(), json={"locked": True}, headers=house.h("Juli")))
    good = {
        "description": "Luz",
        "amount_cents": 100,
        "expense_date": "2026-03-25",
        "payer_member_id": house.members["Juli"],
    }
    model = use_model(
        FakeModel(
            calls_tools(
                tool_use("t1", "propose_expense", good),
                tool_use("t2", "propose_expense", {**good, "amount_cents": 0}),
            ),
            answer("El grupo es de solo lectura."),
        )
    )
    parts = chunks(ask(client, house, "pagué 1 de luz"))
    assert "data-expense-proposal" not in types(parts)
    locked, invalid = tool_results(model, 1)
    assert locked["is_error"] is True and locked["content"]["error"] == "group_locked"
    assert invalid["is_error"] is True and invalid["content"]["error"] == "invalid_input"


class FakeTranscriber:
    model = "fake-stt"

    def __init__(self, text: str = "ayer pagué 45 de luz", fail: bool = False) -> None:
        self.text = text
        self.fail = fail
        self.calls: list[dict[str, Any]] = []

    async def transcribe(
        self, audio: bytes, *, filename: str, content_type: str, prompt: str
    ) -> str:
        self.calls.append(
            {
                "bytes": len(audio),
                "filename": filename,
                "content_type": content_type,
                "prompt": prompt,
            }
        )
        if self.fail:
            raise UpstreamError("down")
        return self.text


def upload(
    client: TestClient,
    house: House,
    audio: bytes,
    *,
    name: str = "recording.m4a",
    content_type: str = "audio/mp4",
    locale: str = "es",
    who: str = "Juli",
) -> Any:
    return client.post(
        house.url("/assistant/transcribe"),
        files={"file": (name, audio, content_type)},
        data={"locale": locale},
        headers=house.h(who),
    )


SPEECH = b"\x00" * 4096


def test_transcribe_unavailable_without_voice(client: TestClient, house: House) -> None:
    r = upload(client, house, SPEECH)
    assert r.status_code == 503 and r.json()["code"] == "voice_unavailable"


def test_transcribe_returns_the_text_with_the_group_names_as_prompt(
    app: FastAPI, client: TestClient, house: House
) -> None:
    stt = FakeTranscriber()
    app.state.transcriber = stt
    nafta = {"name": "Nafta", "icon": "fuel"}
    ok(client.post(house.url("/categories"), json=nafta, headers=house.h("Juli")), 201)
    body = ok(upload(client, house, SPEECH, locale="en"))
    assert body == {"text": "ayer pagué 45 de luz"}
    [call] = stt.calls
    assert call["bytes"] == len(SPEECH)
    assert call["filename"] == "voice.m4a" and call["content_type"] == "audio/mp4"
    names = call["prompt"].split(", ")
    assert names[:2] == ["Juli", "Franco"] and "Nafta" in names


def test_transcribe_refuses_bad_audio(app: FastAPI, client: TestClient, house: House) -> None:
    stt = FakeTranscriber()
    app.state.transcriber = stt
    too_big = upload(client, house, b"\x00" * (2 * 1024 * 1024 + 1))
    assert too_big.status_code == 413 and too_big.json()["code"] == "audio_too_large"
    too_short = upload(client, house, b"\x00" * 100)
    assert too_short.status_code == 422 and too_short.json()["code"] == "audio_too_short"
    wrong = upload(client, house, SPEECH, name="notes.txt", content_type="text/plain")
    assert wrong.status_code == 422 and wrong.json()["code"] == "invalid_request"
    assert upload(client, house, SPEECH, locale="fr").status_code == 422
    assert stt.calls == []


def test_transcribe_takes_a_part_without_its_type(
    app: FastAPI, client: TestClient, house: House
) -> None:
    """Android may not know the type of an .m4a: the extension decides what Groq gets."""
    stt = FakeTranscriber()
    app.state.transcriber = stt
    generic = "application/octet-stream"
    ok(upload(client, house, SPEECH, name="recording-1.m4a", content_type=generic))
    ok(upload(client, house, SPEECH, name="recording-2.mp3", content_type="audio/x-weird"))
    assert [(c["filename"], c["content_type"]) for c in stt.calls] == [
        ("voice.m4a", "audio/mp4"),
        ("voice.mp3", "audio/mpeg"),
    ]


def test_transcribe_upstream_failure_is_a_502(
    app: FastAPI, client: TestClient, house: House
) -> None:
    app.state.transcriber = FakeTranscriber(fail=True)
    r = upload(client, house, SPEECH)
    assert r.status_code == 502 and r.json()["code"] == "assistant_upstream_error"


def test_transcribe_needs_membership(
    app: FastAPI,
    client: TestClient,
    house: House,
    make_user: Callable[[str], TestUser],
) -> None:
    app.state.transcriber = FakeTranscriber()
    stranger = make_user("Stranger")
    r = client.post(
        house.url("/assistant/transcribe"),
        files={"file": ("voice.m4a", SPEECH, "audio/mp4")},
        data={"locale": "es"},
        headers=stranger.headers,
    )
    assert r.status_code == 404
