"""Hidden categories: the category's `hidden` flag."""

from collections.abc import Callable
from datetime import UTC, datetime

import pytest
from fastapi.testclient import TestClient

from tests.conftest import FrozenClock, TestUser
from tests.integration.helpers import House, add_expense, make_house, ok


@pytest.fixture
def house(
    client: TestClient, make_user: Callable[[str], TestUser], frozen_clock: FrozenClock
) -> House:
    frozen_clock.set(datetime(2026, 3, 5, tzinfo=UTC))
    return make_house(client, make_user, ("Juli", "Franco"))


def _category(client: TestClient, house: House, name: str) -> dict[str, object]:
    cats = ok(client.get(house.url("/categories"), headers=house.h("Juli")))
    return next(c for c in cats if c["name"] == name)


def test_categories_start_visible(client: TestClient, house: House) -> None:
    cats = ok(client.get(house.url("/categories"), headers=house.h("Juli")))
    assert cats and all(c["hidden"] is False for c in cats)
    created = ok(
        client.post(house.url("/categories"), json={"name": "Viajes"}, headers=house.h("Juli")),
        201,
    )
    assert created["hidden"] is False
    # Hidden is set on an existing category, never on create.
    r = client.post(
        house.url("/categories"), json={"name": "Otra", "hidden": True}, headers=house.h("Juli")
    )
    assert r.status_code == 422


def test_any_member_hides_and_shows_a_category(client: TestClient, house: House) -> None:
    groceries = house.categories["Groceries"]
    hidden = ok(
        client.patch(
            house.url(f"/categories/{groceries}"), json={"hidden": True}, headers=house.h("Franco")
        )
    )
    assert hidden["hidden"] is True and hidden["is_default"] is True
    assert _category(client, house, "Groceries")["hidden"] is True
    # Other fields leave it as it is.
    ok(
        client.patch(
            house.url(f"/categories/{groceries}"),
            json={"cost_type": "fixed"},
            headers=house.h("Juli"),
        )
    )
    assert _category(client, house, "Groceries")["hidden"] is True
    shown = ok(
        client.patch(
            house.url(f"/categories/{groceries}"), json={"hidden": False}, headers=house.h("Juli")
        )
    )
    assert shown["hidden"] is False


def test_hidden_category_keeps_its_expenses(client: TestClient, house: House) -> None:
    sent = add_expense(
        client, house, "Juli", amount=1000, payer="Juli", date="2026-03-03", category="Transport"
    )
    transport = house.categories["Transport"]
    ok(
        client.patch(
            house.url(f"/categories/{transport}"), json={"hidden": True}, headers=house.h("Juli")
        )
    )
    items = ok(client.get(house.url("/expenses"), headers=house.h("Juli")))["items"]
    assert [e["category_id"] for e in items if e["id"] == sent["id"]] == [transport]
