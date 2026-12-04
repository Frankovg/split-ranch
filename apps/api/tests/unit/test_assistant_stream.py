"""Assistant stream lifecycle: keep-alive comments in silences, and closing on disconnect."""

import asyncio
import uuid
from collections.abc import AsyncGenerator
from datetime import date
from typing import Any
from unittest.mock import MagicMock

import pytest

from split_ranch.api.routers import assistant as router
from split_ranch.assistant import agent, protocol
from split_ranch.assistant.context import GroupContext
from split_ranch.assistant.model import RoundEvent, TextDelta
from split_ranch.core.actor import GroupActor


class _RecordingLog:
    """Stands in for the module's structlog logger (cached, so capture_logs misses it)."""

    def __init__(self) -> None:
        self.infos: list[tuple[str, dict[str, Any]]] = []

    def info(self, event: str, **kw: Any) -> None:
        self.infos.append((event, kw))


class _HangingModel:
    """Sends one delta, then waits forever, like a model still thinking."""

    model = "fake-model"

    def __init__(self) -> None:
        self.closed = False

    async def stream_round(self, **_: Any) -> AsyncGenerator[RoundEvent, None]:
        try:
            yield TextDelta(0, "Hola")
            await asyncio.Event().wait()
        finally:
            self.closed = True


def _ctx() -> GroupContext:
    actor = GroupActor(uuid.uuid4(), uuid.uuid4(), uuid.uuid4(), "admin")
    return GroupContext(actor, "Casa", "Europe/Madrid", date(2026, 3, 25), "es", [], {}, {}, {})


def test_silences_get_a_keepalive_comment(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(router, "KEEPALIVE_SECONDS", 0.01)

    async def turn() -> AsyncGenerator[protocol.Chunk, None]:
        await asyncio.sleep(0.05)
        yield protocol.finish()

    async def collect() -> list[str]:
        return [frame async for frame in router.ui_frames(protocol.start("m1"), turn())]

    frames = asyncio.run(collect())
    assert frames[0] == protocol.encode(protocol.start("m1"))
    assert frames[1] == protocol.KEEPALIVE
    assert frames[-2:] == [protocol.encode(protocol.finish()), protocol.DONE]


def test_closing_the_stream_aborts_the_turn(monkeypatch: pytest.MonkeyPatch) -> None:
    recorded = _RecordingLog()
    monkeypatch.setattr(agent, "log", recorded)
    monkeypatch.setattr(router, "KEEPALIVE_SECONDS", 0.01)
    model = _HangingModel()

    async def disconnect_mid_answer() -> list[str]:
        turn = agent.run_turn(model, _ctx(), [], MagicMock(), max_rounds=3, source="ai_text")
        frames = router.ui_frames(await anext(turn), turn)
        seen = [await anext(frames) for _ in range(4)]
        # What Starlette's response does once the client is gone.
        await frames.aclose()
        return seen

    seen = asyncio.run(disconnect_mid_answer())
    assert protocol.KEEPALIVE in seen
    assert model.closed
    assert [kw["outcome"] for event, kw in recorded.infos if event == "assistant_turn"] == [
        "aborted"
    ]
