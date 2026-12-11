"""Fixed and variable costs: the category's `cost_type`."""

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


def test_new_groups_mark_insurance_and_rent_as_fixed(client: TestClient, house: House) -> None:
    cats = ok(client.get(house.url("/categories"), headers=house.h("Juli")))
    fixed = {c["name"] for c in cats if c["cost_type"] == "fixed"}
    assert fixed == {"Insurance", "Rent and Services"}


def test_new_category_takes_a_cost_type(client: TestClient, house: House) -> None:
    created = ok(
        client.post(
            house.url("/categories"),
            json={"name": "Hipoteca", "cost_type": "fixed"},
            headers=house.h("Juli"),
        ),
        201,
    )
    assert created["cost_type"] == "fixed"
    plain = ok(
        client.post(house.url("/categories"), json={"name": "Viajes"}, headers=house.h("Juli")),
        201,
    )
    assert plain["cost_type"] == "variable"
    bad = client.post(
        house.url("/categories"),
        json={"name": "Otra", "cost_type": "monthly"},
        headers=house.h("Juli"),
    )
    assert bad.status_code == 422


def test_custom_category_cost_type_can_change(client: TestClient, house: House) -> None:
    created = ok(
        client.post(house.url("/categories"), json={"name": "Gimnasio"}, headers=house.h("Juli")),
        201,
    )
    updated = ok(
        client.patch(
            house.url(f"/categories/{created['id']}"),
            json={"cost_type": "fixed"},
            headers=house.h("Franco"),
        )
    )
    assert updated["cost_type"] == "fixed"


def test_default_category_cost_type_can_change(client: TestClient, house: House) -> None:
    # A group can decide its groceries are a fixed cost, and insurance a variable one.
    groceries = house.categories["Groceries"]
    updated = ok(
        client.patch(
            house.url(f"/categories/{groceries}"),
            json={"cost_type": "fixed"},
            headers=house.h("Franco"),
        )
    )
    assert updated["cost_type"] == "fixed" and updated["is_default"] is True
    insurance = house.categories["Insurance"]
    ok(
        client.patch(
            house.url(f"/categories/{insurance}"),
            json={"cost_type": "variable"},
            headers=house.h("Juli"),
        )
    )
    assert _category(client, house, "Insurance")["cost_type"] == "variable"
    assert _category(client, house, "Groceries")["cost_type"] == "fixed"


def test_expenses_have_no_cost_type(client: TestClient, house: House) -> None:
    sent = add_expense(
        client, house, "Juli", amount=1000, payer="Juli", date="2026-03-03", category="Insurance"
    )
    assert "cost_type" not in sent
    add_expense(
        client,
        house,
        "Juli",
        amount=1000,
        payer="Juli",
        date="2026-03-03",
        cost_type="fixed",
        expect=422,
    )
