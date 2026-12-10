"""render_workbook and plan_update, applied to the in-memory spreadsheet (tests/google_fake)."""

import uuid
from dataclasses import replace
from typing import Any

import pytest

from split_ranch.use_cases.sheets_layout import (
    MONTH_ROW,
    PROTECTION,
    README_SHEET,
    TABLE_SHEET,
    CategoryInfo,
    GroupData,
    MemberInfo,
    month_range,
    plan_update,
    render_workbook,
    table_title,
)
from tests.google_fake import FakeGoogle, FakeSheet, Line, table_view

GROCERIES = uuid.UUID(int=1)
INSURANCE = uuid.UUID(int=2)
GARDEN = uuid.UUID(int=3)
OLD = uuid.UUID(int=4)
JULI = uuid.UUID(int=10)
FRANCO = uuid.UUID(int=11)
ANA = uuid.UUID(int=12)
EUR = '#,##0.00 "€"'


def category(cid: uuid.UUID, name: str, **kw: Any) -> CategoryInfo:
    base: dict[str, Any] = {
        "icon": None,
        "is_default": False,
        "cost_type": "variable",
        "sort_key": 0,
        "archived": False,
    }
    return CategoryInfo(id=cid, name=name, **{**base, **kw})


def data(**kw: Any) -> GroupData:
    base: dict[str, Any] = {
        "name": "Ranchos",
        "categories": [
            category(GROCERIES, "Groceries", icon="cart", is_default=True, sort_key=1),
            category(
                INSURANCE,
                "Insurance",
                icon="shield",
                is_default=True,
                cost_type="fixed",
                sort_key=4,
            ),
            category(GARDEN, "Jardín", sort_key=0),
        ],
        "members": [MemberInfo(JULI, "Juli", True), MemberInfo(FRANCO, "Franco", True)],
        "totals": {
            ("2026-11", GROCERIES): 12_345,
            ("2026-11", INSURANCE): 50_000,
            ("2026-12", None): 1_000,
            ("2026-12", GARDEN): 2_500,
        },
        "current_month": "2026-12",
        "updated_at_text": "10/12/2026 18:00",
    }
    return GroupData(**{**base, **kw})


@pytest.fixture
def google() -> FakeGoogle:
    g = FakeGoogle()
    g.grant("tok", "juli@example.com")
    return g


def sync(google: FakeGoogle, file_id: str, group: GroupData) -> FakeSheet:
    google.share(
        file_id, "splitranch@project.iam.gserviceaccount.com", notify=False, access_token="tok"
    )
    layout = google.read_layout(file_id)
    google.batch_update(file_id, plan_update(render_workbook(group), layout))
    return google.file(file_id).tagged(TABLE_SHEET)


def new_file(google: FakeGoogle) -> str:
    return google.create_spreadsheet(
        "tok",
        title="Splitranch — Ranchos",
        locale="es_ES",
        time_zone="Europe/Madrid",
        readme_title="Léeme",
        readme_metadata_key=README_SHEET,
    )


def headers(sheet: FakeSheet) -> list[Any]:
    return [sheet.value(0, c) for c in range(len(sheet.columns))]


# ------------------------------------------------------------------ render


def test_month_range_crosses_years() -> None:
    assert month_range("2026-11", "2027-02") == ["2026-11", "2026-12", "2027-01", "2027-02"]


def test_table_title_strips_forbidden_characters() -> None:
    assert table_title("Casa [2027]: gastos/ingresos?") == "Casa 2027 gastosingresos"
    assert table_title("***") == "Gastos"
    assert len(table_title("x" * 150)) == 100


def test_render_totals_columns_and_months() -> None:
    wb = render_workbook(data())
    assert [c.header for c in wb.columns] == [
        "Mes",
        "Supermercado",
        "Seguros",
        "Jardín",
        "Otros",
        "Total gastos fijos",
        "Total gastos variables",
        "TOTAL",
        "Ahorro Juli",
        "Ahorro Franco",
        "Comentarios",
    ]
    assert wb.months == ["2026-11", "2026-12"]
    nov = wb.values["2026-11"]
    assert nov[("splitranch.total", "fixed")] == 50_000
    assert nov[("splitranch.total", "variable")] == 12_345
    assert nov[("splitranch.total", "all")] == 62_345
    dec = wb.values["2026-12"]
    # No category ("Otros") counts as variable.
    assert dec[("splitranch.category", "none")] == 1_000
    assert dec[("splitranch.total", "variable")] == 3_500
    assert ("splitranch.total", "fixed") not in dec


def test_render_starts_at_current_month_without_expenses() -> None:
    wb = render_workbook(data(totals={}))
    assert wb.months == ["2026-12"]


def test_archived_category_keeps_its_column_only_with_expenses() -> None:
    cats = [*data().categories, category(OLD, "Viejo", archived=True)]
    wb = render_workbook(data(categories=cats))
    assert "Viejo" not in [c.header for c in wb.columns]
    assert ("splitranch.category", str(OLD)) in wb.known
    wb = render_workbook(data(categories=cats, totals={("2026-12", OLD): 100}))
    assert "Viejo" in [c.header for c in wb.columns]


def test_members_who_left_get_no_new_column() -> None:
    members = [MemberInfo(JULI, "Juli", True), MemberInfo(ANA, "Ana", False)]
    wb = render_workbook(data(members=members))
    assert [c.header for c in wb.columns if c.kind == "manual"] == ["Ahorro Juli", "Comentarios"]


# -------------------------------------------------------------------- plan


def test_first_update_builds_both_tabs(google: FakeGoogle) -> None:
    file_id = new_file(google)
    sheet = sync(google, file_id, data())
    f = google.file(file_id)
    assert [s.title for s in f.sheets] == ["Léeme", "Ranchos"]
    assert sheet.frozen_rows == 1
    assert headers(sheet)[:3] == ["Mes", "Supermercado", "Seguros"]
    view = table_view(sheet)
    assert list(view) == ["2026-11", "2026-12"]
    assert view["2026-11"]["Supermercado"] == 123.45
    assert view["2026-11"]["TOTAL"] == 623.45
    assert view["2026-12"]["Seguros"] == 0
    # Manual columns get no values.
    assert view["2026-11"]["Ahorro Juli"] is None
    assert view["2026-11"]["Comentarios"] is None
    # Month cells are dates shown as "enero-2027".
    assert sheet.cell(1, 0).value == 46327  # 2026-11-01
    assert sheet.cell(1, 0).number_format == "mmmm-yyyy"
    assert sheet.cell(1, 1).number_format == EUR
    assert set(sheet.protected.values()) == {PROTECTION}
    readme = f.tagged(README_SHEET)
    assert readme.value(0, 0) == "Splitranch — Ranchos"
    assert any(readme.value(r, 0) == "Última actualización: 10/12/2026 18:00" for r in range(30))


def test_update_is_idempotent(google: FakeGoogle) -> None:
    file_id = new_file(google)
    first = sync(google, file_id, data())
    grid = first.grid()
    second = sync(google, file_id, data())
    assert second.grid() == grid
    # Protection is replaced, not piled up.
    assert len(second.protected) == len(first.protected)


def test_new_custom_category_goes_before_otros_and_new_member_before_comments(
    google: FakeGoogle,
) -> None:
    file_id = new_file(google)
    sync(google, file_id, data())
    cats = [*data().categories, category(OLD, "Mascotas", sort_key=1)]
    members = [*data().members, MemberInfo(ANA, "Ana", True)]
    sheet = sync(google, file_id, data(categories=cats, members=members))
    assert headers(sheet) == [
        "Mes",
        "Supermercado",
        "Seguros",
        "Jardín",
        "Mascotas",
        "Otros",
        "Total gastos fijos",
        "Total gastos variables",
        "TOTAL",
        "Ahorro Juli",
        "Ahorro Franco",
        "Ahorro Ana",
        "Comentarios",
    ]
    assert table_view(sheet)["2026-11"]["Mascotas"] == 0


def test_renamed_category_and_group(google: FakeGoogle) -> None:
    file_id = new_file(google)
    sync(google, file_id, data())
    cats = [replace(c, name="Huerto") if c.id == GARDEN else c for c in data().categories]
    sheet = sync(google, file_id, data(categories=cats, name="Casa"))
    assert "Huerto" in headers(sheet) and "Jardín" not in headers(sheet)
    assert sheet.title == "Casa"


def test_new_month_rows_are_added_across_the_year(google: FakeGoogle) -> None:
    file_id = new_file(google)
    sync(google, file_id, data())
    sheet = sync(
        google,
        file_id,
        data(current_month="2027-02", totals={**data().totals, ("2027-01", GROCERIES): 700}),
    )
    assert list(table_view(sheet)) == ["2026-11", "2026-12", "2027-01", "2027-02"]
    assert table_view(sheet)["2027-01"]["Supermercado"] == 7


def test_manual_cells_survive_and_moved_columns_are_found(google: FakeGoogle) -> None:
    file_id = new_file(google)
    sheet = sync(google, file_id, data())
    juli = headers(sheet).index("Ahorro Juli")
    comments = headers(sheet).index("Comentarios")
    sheet.cell(1, juli).value = 300
    sheet.cell(2, comments).value = "Vacaciones"
    # A member moves "Seguros" to the end, inserts a column of their own and a row.
    sheet.columns.append(sheet.columns.pop(2))
    sheet.columns.insert(1, Line())
    sheet.cell(0, 1).value = "Mi columna"
    sheet.cell(1, 1).value = "nota"
    sheet.rows.insert(2, Line())
    sheet = sync(google, file_id, data(totals={**data().totals, ("2026-11", INSURANCE): 60_000}))
    view = table_view(sheet)
    assert view["2026-11"]["Seguros"] == 600
    assert view["2026-11"]["Ahorro Juli"] == 300
    assert view["2026-12"]["Comentarios"] == "Vacaciones"
    assert view["2026-11"]["Mi columna"] == "nota"
    assert headers(sheet)[-1] == "Seguros"


def test_deleted_app_column_and_row_come_back(google: FakeGoogle) -> None:
    file_id = new_file(google)
    sheet = sync(google, file_id, data())
    total = headers(sheet).index("TOTAL")
    del sheet.columns[total]
    nov = next(i for i, r in enumerate(sheet.rows) if (MONTH_ROW, "2026-11") in r.metadata)
    del sheet.rows[nov]
    sheet = sync(google, file_id, data())
    assert headers(sheet).index("TOTAL") == total
    assert list(table_view(sheet)) == ["2026-11", "2026-12"]
    assert table_view(sheet)["2026-11"]["TOTAL"] == 623.45


def test_deleted_tabs_are_recreated_without_title_clashes(google: FakeGoogle) -> None:
    file_id = new_file(google)
    sync(google, file_id, data())
    f = google.file(file_id)
    # A member deletes both tabs and creates their own "Ranchos".
    f.sheets = [FakeSheet(99, "Ranchos", [Line()], [Line()])]
    sheet = sync(google, file_id, data())
    assert sheet.title == "Ranchos (2)"
    assert [s.title for s in f.sheets] == ["Léeme", "Ranchos (2)", "Ranchos"]
