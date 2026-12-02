"""A write builds its response before it commits: nothing reads the database afterwards.

A read after the commit checks out a connection again (another pre-ping and BEGIN) and
leaves that transaction open until the session closes, which happens after the response
and its background push to Expo. Expired attributes count too: an UPDATE must return the
new `updated_at` instead of leaving it to be loaded on the next access.
"""

from collections.abc import Callable

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import event
from sqlalchemy.orm import Session

from tests.conftest import TestUser
from tests.integration.helpers import House, add_expense, make_house, ok, pay


class TransactionLog:
    """`begin` / `commit` of the request session, in order."""

    def __init__(self, session: Session) -> None:
        self.events: list[str] = []
        event.listen(session, "after_begin", self._begin)
        event.listen(session, "after_commit", self._commit)

    def _begin(self, *_args: object) -> None:
        self.events.append("begin")

    def _commit(self, *_args: object) -> None:
        self.events.append("commit")

    def assert_ends_with_commit(self, call: Callable[[], object]) -> None:
        self.events.clear()
        call()
        assert "commit" in self.events, self.events
        assert self.events[-1] == "commit", f"a transaction began after the commit: {self.events}"


@pytest.fixture
def txlog(db_session: Session) -> TransactionLog:
    return TransactionLog(db_session)


@pytest.fixture
def house(client: TestClient, make_user: Callable[[str], TestUser]) -> House:
    return make_house(client, make_user)


def test_group_writes(
    client: TestClient,
    make_user: Callable[[str], TestUser],
    house: House,
    txlog: TransactionLog,
) -> None:
    admin = house.h("Juli")
    txlog.assert_ends_with_commit(
        lambda: ok(client.post("/v1/groups", json={"name": "Viaje"}, headers=admin), 201)
    )
    txlog.assert_ends_with_commit(
        lambda: ok(client.patch(house.url(), json={"name": "Casa nueva"}, headers=admin))
    )
    txlog.assert_ends_with_commit(
        lambda: ok(client.delete(house.url(f"/members/{house.members['Ana']}"), headers=admin))
    )
    code = ok(client.post(house.url("/invitations"), headers=admin))["code"]
    newcomer = make_user("Leo")
    txlog.assert_ends_with_commit(
        lambda: ok(client.post(f"/v1/invitations/{code}/accept", headers=newcomer.headers))
    )


def test_profile_and_category_writes(
    client: TestClient, house: House, txlog: TransactionLog
) -> None:
    txlog.assert_ends_with_commit(
        lambda: ok(client.patch("/v1/me", json={"display_name": "Juli B"}, headers=house.h("Juli")))
    )
    category = house.categories["Groceries"]
    txlog.assert_ends_with_commit(
        lambda: ok(
            client.patch(
                house.url(f"/categories/{category}"),
                json={"color": "#000000"},
                headers=house.h("Juli"),
            )
        )
    )


def test_expense_writes(client: TestClient, house: House, txlog: TransactionLog) -> None:
    created: dict[str, object] = {}
    txlog.assert_ends_with_commit(
        lambda: created.update(
            add_expense(client, house, "Juli", amount=900, payer="Juli", date="2026-11-01")
        )
    )
    url = house.url(f"/expenses/{created['id']}")
    updated: dict[str, object] = {}

    def update() -> None:
        updated.update(
            ok(
                client.patch(
                    url,
                    json={"amount_cents": 1200},
                    headers=house.h("Franco", **{"If-Match": '"1"'}),
                )
            )
        )

    txlog.assert_ends_with_commit(update)
    assert updated["amount_cents"] == 1200
    txlog.assert_ends_with_commit(
        lambda: ok(
            client.delete(url, headers=house.h("Franco", **{"If-Match": '"2"'})),
            204,
        )
    )


def test_payment_writes(client: TestClient, house: House, txlog: TransactionLog) -> None:
    add_expense(client, house, "Juli", amount=900, payer="Juli", date="2026-11-01")
    payment: dict[str, object] = {}
    txlog.assert_ends_with_commit(
        lambda: payment.update(pay(client, house, "Franco", payer="Franco", to="Juli", amount=300))
    )
    confirmed: dict[str, object] = {}

    def confirm() -> None:
        confirmed.update(
            ok(
                client.post(
                    house.url(f"/payments/{payment['id']}/confirm"),
                    json={},
                    headers=house.h("Juli", **{"If-Match": '"1"'}),
                )
            )
        )

    txlog.assert_ends_with_commit(confirm)
    assert confirmed["status"] == "confirmed"
