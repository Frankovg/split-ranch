"""Statements per request on the hot paths, read from the access log (`db_statements`).

Each test request runs inside the test's outer transaction, so the session's BEGIN and
COMMIT show up here as SAVEPOINT / RELEASE SAVEPOINT statements: the counts match the
round trips a request makes in production, minus the pool's pre-ping. A budget going up
means a request got slower: lower it when a change saves queries, never raise it lightly.
"""

from collections.abc import Callable
from typing import Any

import pytest
import structlog
from fastapi.testclient import TestClient
from httpx import Response
from structlog.testing import capture_logs

from split_ranch import main
from split_ranch.core.settings import Settings
from tests.conftest import TestUser
from tests.integration.helpers import House, add_expense, make_house, ok, pay

# Endpoint -> highest number of statements it may run (before the 2026-12 round of
# query reductions, in brackets).
BUDGETS: dict[str, int] = {
    "get_group": 3,  # (5)
    "list_expenses": 4,  # (4)
    "preview_expense": 4,  # (8)
    "create_expense": 9,  # (18)
    "update_expense_amount": 12,  # (21)
    "update_expense_text": 9,  # (13)
    "delete_expense": 9,  # (12)
    "record_payment": 8,  # (11)
    "confirm_payment": 6,  # (6)
    "get_balance": 5,  # (5)
    "list_split_rules": 3,  # (4)
}


@pytest.fixture
def settings(settings: Settings) -> Settings:
    # INFO for the access log; the ensure_user cache on, as in production.
    return settings.model_copy(update={"log_level": "INFO", "ensure_user_cache_seconds": 300})


@pytest.fixture(autouse=True)
def fresh_logger(monkeypatch: pytest.MonkeyPatch) -> None:
    # Loggers are cached on first use: an earlier test may have cached the WARNING-level one.
    monkeypatch.setattr(main, "log", structlog.get_logger("split_ranch.main"))


@pytest.fixture
def house(client: TestClient, make_user: Callable[[str], TestUser]) -> House:
    return make_house(client, make_user)


def statements(call: Callable[[], Response], status: int = 200) -> tuple[int, Any]:
    with capture_logs() as entries:
        response = call()
    body = ok(response, status)
    [entry] = [e for e in entries if e.get("event") == "request"]
    return int(entry["db_statements"]), body


def test_hot_paths_stay_within_budget(client: TestClient, house: House) -> None:
    juli, franco = house.h("Juli"), house.h("Franco")
    # Warm the ensure_user cache for both callers (as on any request after the first).
    ok(client.get("/v1/me", headers=juli))
    ok(client.get("/v1/me", headers=franco))
    counts: dict[str, int] = {}

    counts["get_group"], _ = statements(lambda: client.get(house.url(), headers=juli))
    expense_body = {
        "amount_cents": 900,
        "description": "Super",
        "payer_member_id": house.members["Juli"],
        "category_id": house.categories["Groceries"],
        "expense_date": "2026-11-01",
    }
    preview_body = {k: v for k, v in expense_body.items() if k != "description"}
    counts["preview_expense"], _ = statements(
        lambda: client.post(house.url("/expenses/preview"), json=preview_body, headers=juli)
    )
    counts["create_expense"], expense = statements(
        lambda: client.post(house.url("/expenses"), json=expense_body, headers=juli), 201
    )
    add_expense(client, house, "Franco", amount=1500, payer="Franco", date="2026-11-02")
    counts["list_expenses"], _ = statements(
        lambda: client.get(house.url("/expenses"), headers=juli)
    )
    url = house.url(f"/expenses/{expense['id']}")
    counts["update_expense_amount"], _ = statements(
        lambda: client.patch(
            url, json={"amount_cents": 1200}, headers={**franco, "If-Match": '"1"'}
        )
    )
    counts["update_expense_text"], _ = statements(
        lambda: client.patch(
            url, json={"description": "Mercado"}, headers={**franco, "If-Match": '"2"'}
        )
    )
    counts["delete_expense"], _ = statements(
        lambda: client.delete(url, headers={**franco, "If-Match": '"3"'}), 204
    )
    payment = pay(client, house, "Franco", payer="Franco", to="Juli", amount=100)
    counts["record_payment"], _ = statements(
        lambda: client.post(
            house.url("/payments"),
            json={
                "id": "0192f0a0-0000-7000-8000-000000000001",
                "from_member_id": house.members["Franco"],
                "to_member_id": house.members["Juli"],
                "amount_cents": 200,
                "method": "bizum",
            },
            headers=franco,
        ),
        201,
    )
    counts["confirm_payment"], _ = statements(
        lambda: client.post(
            house.url(f"/payments/{payment['id']}/confirm"),
            json={},
            headers={**juli, "If-Match": '"1"'},
        )
    )
    counts["get_balance"], _ = statements(lambda: client.get(house.url("/balance"), headers=juli))
    counts["list_split_rules"], _ = statements(
        lambda: client.get(house.url("/split-rules"), headers=juli)
    )

    print("\nstatements per request:", counts)
    over = {k: (v, BUDGETS[k]) for k, v in counts.items() if v > BUDGETS[k]}
    assert not over, f"over budget (count, budget): {over}"
