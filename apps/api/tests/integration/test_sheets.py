"""Google Sheets end to end against the in-memory Google (tests/google_fake).

Background updates (payments, members joining or leaving) run right away inside the
test's transaction: the scheduler dependency is replaced by a synchronous one.
"""

from collections.abc import Callable
from datetime import datetime
from uuid import UUID

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from split_ranch.api.deps import get_sheets_scheduler
from split_ranch.integrations.google_sheets import DRIVE_FILE_SCOPE
from split_ranch.models import History
from split_ranch.use_cases.sheets import sync_group
from split_ranch.use_cases.sheets_layout import README_SHEET, TABLE_SHEET
from tests.conftest import FrozenClock, TestUser
from tests.google_fake import SERVICE_ACCOUNT, FakeGoogle, table_view
from tests.integration.helpers import House, add_expense, make_house, ok, pay


class SyncScheduler:
    def __init__(self, session: Session, google: FakeGoogle) -> None:
        self.session = session
        self.google = google
        self.scheduled: list[UUID] = []

    def schedule_sync(self, group_id: UUID) -> None:
        self.scheduled.append(group_id)
        sync_group(self.session, self.google, group_id)


@pytest.fixture
def google(app: FastAPI) -> FakeGoogle:
    fake = FakeGoogle()
    app.state.sheets_gateway = fake
    return fake


@pytest.fixture
def scheduler(app: FastAPI, db_session: Session, google: FakeGoogle) -> SyncScheduler:
    sync = SyncScheduler(db_session, google)
    app.dependency_overrides[get_sheets_scheduler] = lambda: sync
    return sync


@pytest.fixture
def house(
    client: TestClient,
    make_user: Callable[[str], TestUser],
    frozen_clock: FrozenClock,
    scheduler: SyncScheduler,
) -> House:
    frozen_clock.set(datetime(2026, 12, 10, 12, 0))
    return make_house(client, make_user)


def email(client: TestClient, house: House, name: str) -> str:
    address: str = ok(client.get("/v1/me", headers=house.h(name)))["email"]
    return address


def connect(
    client: TestClient, house: House, google: FakeGoogle, who: str = "Juli", expect: int = 201
) -> dict[str, object]:
    google.grant(f"token-{who}", email(client, house, who))
    body: dict[str, object] = ok(
        client.post(
            house.url("/sheets"), json={"access_token": f"token-{who}"}, headers=house.h(who)
        ),
        expect,
    )
    return body


def test_config_reports_sheets_from_the_credentials(app: FastAPI, client: TestClient) -> None:
    assert ok(client.get("/v1/config"))["features"]["sheets"] is False


def test_routes_answer_503_without_google(app: FastAPI, client: TestClient, house: House) -> None:
    app.state.sheets_gateway = None
    r = client.post(house.url("/sheets"), json={"access_token": "x"}, headers=house.h("Juli"))
    assert (r.status_code, r.json()["code"]) == (503, "sheets_unavailable")


def test_connect_creates_shares_and_writes(
    client: TestClient, house: House, google: FakeGoogle, db_session: Session
) -> None:
    add_expense(
        client, house, "Juli", amount=4_000, payer="Juli", date="2026-11-03", category="Groceries"
    )
    add_expense(
        client,
        house,
        "Ana",
        amount=90_000,
        payer="Ana",
        date="2026-12-01",
        category="Rent and Services",
    )
    add_expense(client, house, "Ana", amount=500, payer="Ana", date="2026-12-02")
    # Personal expenses are left out.
    add_expense(
        client,
        house,
        "Ana",
        amount=777,
        payer="Ana",
        date="2026-12-02",
        split={"split_type": "personal"},
    )
    status = connect(client, house, google)
    assert status["error"] is None
    assert status["owner_member_id"] == house.members["Juli"]
    assert status["synced_at"] is not None
    f = google.file()
    assert (
        status["spreadsheet_url"]
        == f"https://docs.google.com/spreadsheets/d/{next(iter(google.files))}/edit"
    )
    assert f.title == "Splitranch — Casa"
    assert (f.locale, f.time_zone) == ("es_ES", "Europe/Madrid")
    assert f.editors() == {
        SERVICE_ACCOUNT,
        email(client, house, "Franco"),
        email(client, house, "Ana"),
    }
    view = table_view(f.tagged(TABLE_SHEET))
    assert list(view) == ["2026-11", "2026-12"]
    assert view["2026-11"]["Supermercado"] == 40
    assert view["2026-12"]["Alquiler y servicios"] == 900
    assert view["2026-12"]["Otros"] == 5
    assert view["2026-12"]["Total gastos fijos"] == 900
    assert view["2026-12"]["Total gastos variables"] == 5
    assert view["2026-12"]["TOTAL"] == 905
    assert {"Ahorro Juli", "Ahorro Franco", "Ahorro Ana", "Comentarios"} <= set(view["2026-11"])
    assert f.tagged(README_SHEET).title == "Léeme"

    group = ok(client.get(house.url(), headers=house.h("Ana")))
    assert group["sheets"] == status
    actions = db_session.scalars(
        select(History.action).where(History.group_id == UUID(house.id))
    ).all()
    assert "sheets_connect" in actions


def test_connect_checks_the_token(client: TestClient, house: House, google: FakeGoogle) -> None:
    google.grant("no-scope", email(client, house, "Juli"), scopes=("openid",))
    r = client.post(
        house.url("/sheets"), json={"access_token": "no-scope"}, headers=house.h("Juli")
    )
    assert (r.status_code, r.json()["code"]) == (422, "google_token_invalid")
    google.grant("franco", email(client, house, "Franco"), scopes=(DRIVE_FILE_SCOPE,))
    r = client.post(house.url("/sheets"), json={"access_token": "franco"}, headers=house.h("Juli"))
    assert (r.status_code, r.json()["code"]) == (422, "google_account_mismatch")
    assert google.files == {}


def test_connect_twice_is_a_conflict(client: TestClient, house: House, google: FakeGoogle) -> None:
    connect(client, house, google)
    r = client.post(
        house.url("/sheets"), json={"access_token": "token-Juli"}, headers=house.h("Ana")
    )
    assert (r.status_code, r.json()["code"]) == (409, "sheets_connected")


def test_google_failure_on_create_is_a_502(
    client: TestClient, house: House, google: FakeGoogle
) -> None:
    google.fail("create_spreadsheet")
    google.grant("token-Juli", email(client, house, "Juli"))
    r = client.post(
        house.url("/sheets"), json={"access_token": "token-Juli"}, headers=house.h("Juli")
    )
    assert (r.status_code, r.json()["code"]) == (502, "google_error")
    assert ok(client.get(house.url(), headers=house.h("Juli")))["sheets"] is None


def test_sync_button_rewrites_the_month(
    client: TestClient, house: House, google: FakeGoogle, frozen_clock: FrozenClock
) -> None:
    connect(client, house, google)
    add_expense(
        client,
        house,
        "Franco",
        amount=1_234,
        payer="Franco",
        date="2026-12-05",
        category="Groceries",
    )
    frozen_clock.set(datetime(2027, 1, 2, 9, 0))
    status = ok(client.post(house.url("/sheets/sync"), headers=house.h("Franco")))
    assert status["synced_at"].startswith("2027-01-02")
    view = table_view(google.file().tagged(TABLE_SHEET))
    assert list(view) == ["2026-12", "2027-01"]
    assert view["2026-12"]["Supermercado"] == 12.34
    assert view["2027-01"]["TOTAL"] == 0


def test_sync_without_a_spreadsheet_is_a_conflict(
    client: TestClient, house: House, google: FakeGoogle
) -> None:
    r = client.post(house.url("/sheets/sync"), headers=house.h("Juli"))
    assert (r.status_code, r.json()["code"]) == (409, "sheets_not_connected")


def test_lost_access_is_stored_and_reconnect_makes_a_new_file(
    client: TestClient, house: House, google: FakeGoogle
) -> None:
    first = connect(client, house, google)
    file_id = next(iter(google.files))
    google.files[file_id].permissions = {
        k: v for k, v in google.files[file_id].permissions.items() if v[0] != SERVICE_ACCOUNT
    }
    status = ok(client.post(house.url("/sheets/sync"), headers=house.h("Juli")))
    assert status["error"] == "access_lost"
    assert status["synced_at"] == first["synced_at"]
    again = connect(client, house, google, who="Ana")
    assert again["error"] is None
    assert again["spreadsheet_url"] != first["spreadsheet_url"]
    assert again["owner_member_id"] == house.members["Ana"]


def test_google_error_then_recovery(client: TestClient, house: House, google: FakeGoogle) -> None:
    connect(client, house, google)
    google.fail("batch_update", 500)
    assert (
        ok(client.post(house.url("/sheets/sync"), headers=house.h("Juli")))["error"]
        == "google_error"
    )
    assert ok(client.post(house.url("/sheets/sync"), headers=house.h("Juli")))["error"] is None


def test_payment_can_update_the_sheet(
    client: TestClient, house: House, google: FakeGoogle, scheduler: SyncScheduler
) -> None:
    connect(client, house, google)
    add_expense(client, house, "Juli", amount=3_000, payer="Juli", date="2026-12-06")
    pay(client, house, "Ana", payer="Ana", to="Juli", amount=1_000)
    assert scheduler.scheduled == []
    assert table_view(google.file().tagged(TABLE_SHEET))["2026-12"]["TOTAL"] == 0
    pay(client, house, "Ana", payer="Ana", to="Juli", amount=1_000, sync_sheets=True)
    assert scheduler.scheduled == [UUID(house.id)]
    assert table_view(google.file().tagged(TABLE_SHEET))["2026-12"]["TOTAL"] == 30


def test_payment_with_sync_and_no_sheet_is_fine(
    client: TestClient, house: House, google: FakeGoogle
) -> None:
    add_expense(client, house, "Juli", amount=3_000, payer="Juli", date="2026-12-06")
    pay(client, house, "Ana", payer="Ana", to="Juli", amount=1_000, sync_sheets=True)
    assert google.calls == []


def test_members_joining_and_leaving_gain_and_lose_access(
    client: TestClient,
    house: House,
    google: FakeGoogle,
    make_user: Callable[[str], TestUser],
) -> None:
    connect(client, house, google)
    f = google.file()
    leo = make_user("Leo")
    code = ok(client.post(house.url("/invitations"), headers=house.h("Juli")))["code"]
    ok(client.post(f"/v1/invitations/{code}/accept", headers=leo.headers))
    leo_email = ok(client.get("/v1/me", headers=leo.headers))["email"]
    assert leo_email in f.editors()
    assert "Ahorro Leo" in table_view(f.tagged(TABLE_SHEET))["2026-12"]

    franco_email = email(client, house, "Franco")
    ok(client.post(house.url("/members/me/leave"), headers=house.h("Franco")), 204)
    assert franco_email not in f.editors()
    ok(client.delete(house.url(f"/members/{house.members['Ana']}"), headers=house.h("Juli")))
    assert email(client, house, "Ana") not in f.editors()
    # Their columns stay.
    assert {"Ahorro Franco", "Ahorro Ana"} <= set(table_view(f.tagged(TABLE_SHEET))["2026-12"])


def test_share_failure_still_writes(client: TestClient, house: House, google: FakeGoogle) -> None:
    connect(client, house, google)
    google.fail("list_permissions", 403)
    status = ok(client.post(house.url("/sheets/sync"), headers=house.h("Juli")))
    assert status["error"] == "share_failed"


def test_disconnect_owner_or_admin_only(
    client: TestClient, house: House, google: FakeGoogle
) -> None:
    connect(client, house, google, who="Franco")
    r = client.delete(house.url("/sheets"), headers=house.h("Ana"))
    assert r.status_code == 403
    ok(client.delete(house.url("/sheets"), headers=house.h("Juli")), 204)
    assert ok(client.get(house.url(), headers=house.h("Franco")))["sheets"] is None
    # The file stays in the owner's Drive.
    assert len(google.files) == 1
    r = client.delete(house.url("/sheets"), headers=house.h("Juli"))
    assert (r.status_code, r.json()["code"]) == (409, "sheets_not_connected")


def test_non_members_cannot_touch_the_sheet(
    client: TestClient, house: House, google: FakeGoogle, make_user: Callable[[str], TestUser]
) -> None:
    outsider = make_user("Eve")
    r = client.post(house.url("/sheets/sync"), headers=outsider.headers)
    assert r.status_code == 404
