"""The group's spreadsheet as pure functions (docs/06), no I/O.

- `render_workbook(data)` turns the group's data into a `Workbook`: the table tab's title,
  its columns in order (key, header, kind), one row per month and every month's totals.
- `plan_update(workbook, layout)` compares it with the file (its sheets and developer
  metadata) and returns the `spreadsheets.batchUpdate` requests: missing sheets, rows and
  columns, headers, values, formats and protection, in one batch.

Rows and columns are found by developer metadata, never by position or header text, so
members can move, insert, hide or rename them. The plan never deletes a row or column and
never writes a cell of a manual column below its header.
"""

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from typing import Any, Literal
from uuid import UUID

from split_ranch.integrations.google_sheets import FileLayout, SheetInfo

# Developer metadata keys (docs/06 "Finding rows and columns").
TABLE_SHEET = "splitranch.table"
README_SHEET = "splitranch.readme"
MONTH_COL = "splitranch.month_col"
CATEGORY_COL = "splitranch.category"
TOTAL_COL = "splitranch.total"
SAVINGS_COL = "splitranch.savings"
COMMENTS_COL = "splitranch.comments"
HEADER_ROW = "splitranch.header"
MONTH_ROW = "splitranch.month"
COLUMN_KEYS = frozenset({MONTH_COL, CATEGORY_COL, TOTAL_COL, SAVINGS_COL, COMMENTS_COL})
ROW_KEYS = frozenset({HEADER_ROW, MONTH_ROW})
FLAG = "1"  # value of keys that need none
NO_CATEGORY = "none"
# Protected ranges the app adds (and replaces on every update) carry this description.
PROTECTION = "splitranch"

README_TITLE = "Léeme"
DEFAULT_TABLE_TITLE = "Gastos"
MAX_TITLE_LENGTH = 100
README_ROWS = 40
APP_URL = "https://split.ranch"

# Spanish names of the default categories, by icon key (the app's i18n `categories.default`).
DEFAULT_CATEGORY_NAMES = {
    "ticket": "Ocio",
    "cart": "Supermercado",
    "heart": "Salud",
    "sofa": "Hogar",
    "shield": "Seguros",
    "home": "Alquiler y servicios",
    "utensils": "Restaurantes y bares",
    "bag": "Compras",
    "bus": "Transporte",
}
MONTHS_ES = (
    "enero",
    "febrero",
    "marzo",
    "abril",
    "mayo",
    "junio",
    "julio",
    "agosto",
    "septiembre",
    "octubre",
    "noviembre",
    "diciembre",
)

ColumnKind = Literal["month", "default", "custom", "other", "total", "manual"]
ColumnKey = tuple[str, str]  # (metadata key, metadata value)
RowKey = tuple[str, str]

HEADER_ROW_KEY: RowKey = (HEADER_ROW, FLAG)
MONTH_KEY: ColumnKey = (MONTH_COL, FLAG)
OTHER_KEY: ColumnKey = (CATEGORY_COL, NO_CATEGORY)
FIXED_KEY: ColumnKey = (TOTAL_COL, "fixed")
VARIABLE_KEY: ColumnKey = (TOTAL_COL, "variable")
ALL_KEY: ColumnKey = (TOTAL_COL, "all")
COMMENTS_KEY: ColumnKey = (COMMENTS_COL, FLAG)

# Header colours (docs/06): the read-me gives the legend.
Rgb = tuple[float, float, float]


def _hex(value: str) -> Rgb:
    return (int(value[1:3], 16) / 255, int(value[3:5], 16) / 255, int(value[5:7], 16) / 255)


HEADER_COLOURS: dict[ColumnKind, Rgb] = {
    "month": _hex("#434343"),
    "default": _hex("#CFE2F3"),
    "other": _hex("#CFE2F3"),
    "custom": _hex("#D9EAD3"),
    "total": _hex("#FCE5CD"),
    "manual": _hex("#FFF2CC"),
}
MANUAL_FILL = _hex("#FFFBEB")
WHITE = (1.0, 1.0, 1.0)
BLACK = (0.0, 0.0, 0.0)
EURO_FORMAT = '#,##0.00 "€"'
MONTH_FORMAT = "mmmm-yyyy"
AMOUNT_KINDS: frozenset[ColumnKind] = frozenset({"default", "custom", "other", "total"})
APP_KINDS: frozenset[ColumnKind] = AMOUNT_KINDS | {"month"}
# Characters some spreadsheet apps refuse in a tab title.
_TITLE_FORBIDDEN = set("[]*?/\\:")

# ------------------------------------------------------------------ render


@dataclass(frozen=True)
class CategoryInfo:
    id: UUID
    name: str
    icon: str | None
    is_default: bool
    cost_type: str
    sort_key: int
    archived: bool


@dataclass(frozen=True)
class MemberInfo:
    id: UUID
    name: str
    active: bool


@dataclass(frozen=True)
class GroupData:
    name: str
    # Default categories first, then custom ones, each in the app's order.
    categories: Sequence[CategoryInfo]
    # Members in the app's order.
    members: Sequence[MemberInfo]
    # (month "YYYY-MM", category id or None) -> cents of live, non-personal expenses.
    totals: Mapping[tuple[str, UUID | None], int]
    current_month: str
    # When this update runs, as shown in the read-me (group time zone).
    updated_at_text: str


@dataclass(frozen=True)
class Column:
    key: ColumnKey
    header: str
    kind: ColumnKind


@dataclass(frozen=True)
class Workbook:
    group_name: str
    title: str
    # The table's columns, in order.
    columns: Sequence[Column]
    # Every column the app knows (archived categories and members who left too), so a
    # column that is in the file but no longer wanted still gets its header and values.
    known: Mapping[ColumnKey, Column]
    months: Sequence[str]
    # month -> column key -> cents, for the amount columns (missing = 0).
    values: Mapping[str, Mapping[ColumnKey, int]]
    updated_at_text: str


def table_title(name: str) -> str:
    cleaned = "".join(c for c in name if c not in _TITLE_FORBIDDEN and c.isprintable()).strip()
    return cleaned[:MAX_TITLE_LENGTH].strip() or DEFAULT_TABLE_TITLE


def month_range(first: str, last: str) -> list[str]:
    year, month = int(first[:4]), int(first[5:7])
    end = (int(last[:4]), int(last[5:7]))
    months: list[str] = []
    while (year, month) <= end:
        months.append(f"{year:04d}-{month:02d}")
        year, month = (year + 1, 1) if month == 12 else (year, month + 1)
    return months


def category_header(category: CategoryInfo) -> str:
    if category.is_default and category.icon in DEFAULT_CATEGORY_NAMES:
        return DEFAULT_CATEGORY_NAMES[category.icon]
    return category.name


def render_workbook(data: GroupData) -> Workbook:
    by_id = {c.id: c for c in data.categories}
    used = {cat for (_, cat), cents in data.totals.items() if cents}
    known: dict[ColumnKey, Column] = {}

    def add(column: Column) -> Column:
        known[column.key] = column
        return column

    month_column = add(Column(MONTH_KEY, "Mes", "month"))
    category_columns: list[Column] = []
    for category in data.categories:
        kind: ColumnKind = "default" if category.is_default else "custom"
        column = add(Column((CATEGORY_COL, str(category.id)), category_header(category), kind))
        # An archived category keeps its column only once it has expenses.
        if not category.archived or category.id in used:
            category_columns.append(column)
    # Defaults before custom ones, whatever their sort keys.
    category_columns.sort(key=lambda c: c.kind != "default")
    other = add(Column(OTHER_KEY, "Otros", "other"))
    totals = [
        add(Column(FIXED_KEY, "Total gastos fijos", "total")),
        add(Column(VARIABLE_KEY, "Total gastos variables", "total")),
        add(Column(ALL_KEY, "TOTAL", "total")),
    ]
    savings: list[Column] = []
    for member in data.members:
        column = add(Column((SAVINGS_COL, str(member.id)), f"Ahorro {member.name}", "manual"))
        if member.active:
            savings.append(column)
    comments = add(Column(COMMENTS_KEY, "Comentarios", "manual"))

    months_with_data = [month for (month, _), cents in data.totals.items() if cents]
    first = min([*months_with_data, data.current_month])
    last = max([*months_with_data, data.current_month])
    months = month_range(first, last)

    values: dict[str, dict[ColumnKey, int]] = {m: {} for m in months}
    for (month, category_id), cents in data.totals.items():
        if not cents or month not in values:
            continue
        row = values[month]
        found = by_id.get(category_id) if category_id is not None else None
        # An expense without a (known) category is "Otros", a variable cost.
        key = (CATEGORY_COL, str(found.id)) if found is not None else OTHER_KEY
        total = FIXED_KEY if found is not None and found.cost_type == "fixed" else VARIABLE_KEY
        for k in (key, total, ALL_KEY):
            row[k] = row.get(k, 0) + cents

    return Workbook(
        group_name=data.name,
        title=table_title(data.name),
        columns=[month_column, *category_columns, other, *totals, *savings, comments],
        known=known,
        months=months,
        values=values,
        updated_at_text=data.updated_at_text,
    )


# -------------------------------------------------------------------- plan


def readme_lines(workbook: Workbook, title: str) -> list[str]:
    return [
        f"Splitranch — {workbook.group_name}",
        "",
        f"La app Splitranch crea y actualiza este archivo. La pestaña «{title}» tiene una "
        "fila por mes con el total de gastos del grupo en cada categoría.",
        "",
        "Columnas que rellena la app (las sobrescribe en cada actualización): Mes, una por "
        "categoría, Otros, Total gastos fijos, Total gastos variables y TOTAL.",
        "Columnas para rellenar a mano (la app nunca las toca): Ahorro de cada miembro y "
        "Comentarios.",
        "",
        "Colores de la cabecera:",
        "• Azul: categorías por defecto y Otros (gastos sin categoría).",
        "• Verde: categorías creadas por el grupo.",
        "• Naranja: totales. Cada categoría es un gasto fijo o variable (se elige en la app); "
        "Otros cuenta como variable.",
        "• Amarillo: columnas manuales.",
        "",
        "Los gastos personales no se cuentan. Cada actualización recalcula todos los meses "
        "con los gastos de la app.",
        "Se pueden mover, ocultar o renombrar filas y columnas: la app las encuentra igual. "
        "Si se borra una fila o columna de la app, vuelve a aparecer en la siguiente "
        "actualización.",
        "La cuenta de servicio de Splitranch figura como editora: es la que escribe las "
        "actualizaciones.",
        "",
        f"Última actualización: {workbook.updated_at_text}",
        APP_URL,
    ]


def _colour(rgb: Rgb) -> dict[str, float]:
    return {"red": rgb[0], "green": rgb[1], "blue": rgb[2]}


def _month_serial(month: str) -> int:
    """Spreadsheet date serial (days since 1899-12-30) of the month's first day."""
    return (date(int(month[:4]), int(month[5:7]), 1) - date(1899, 12, 30)).days


def _unique_title(wanted: str, taken: Iterable[str]) -> str:
    lowered = {t.casefold() for t in taken}
    title, n = wanted, 2
    while title.casefold() in lowered:
        suffix = f" ({n})"
        title = wanted[: MAX_TITLE_LENGTH - len(suffix)] + suffix
        n += 1
    return title


def _metadata(key: tuple[str, str], location: dict[str, Any]) -> dict[str, Any]:
    return {
        "createDeveloperMetadata": {
            "developerMetadata": {
                "metadataKey": key[0],
                "metadataValue": key[1],
                "location": location,
                "visibility": "DOCUMENT",
            }
        }
    }


def _dimension_location(sheet_id: int, dimension: str, index: int) -> dict[str, Any]:
    return {
        "dimensionRange": {
            "sheetId": sheet_id,
            "dimension": dimension,
            "startIndex": index,
            "endIndex": index + 1,
        }
    }


def _runs(indices: Iterable[int]) -> list[list[int]]:
    """Consecutive runs of sorted indices: [1, 2, 4] -> [[1, 2], [4]]."""
    runs: list[list[int]] = []
    for i in sorted(indices):
        if runs and runs[-1][-1] == i - 1:
            runs[-1].append(i)
        else:
            runs.append([i])
    return runs


class _Table:
    """The table tab while the plan is built: the key at each row and column index,
    updated as the planned requests insert rows and columns."""

    def __init__(self, sheet_id: int, columns: list[ColumnKey | None], rows: list[RowKey | None]):
        self.sheet_id = sheet_id
        self.columns = columns
        self.rows = rows

    def ensure(
        self,
        requests: list[dict[str, Any]],
        dimension: Literal["ROWS", "COLUMNS"],
        wanted: Sequence[tuple[str, str]],
    ) -> None:
        """Inserts each missing key right after the nearest earlier wanted key that is in
        the sheet (or first), and tags it."""
        items: list[Any] = self.rows if dimension == "ROWS" else self.columns
        for i, key in enumerate(wanted):
            if key in items:
                continue
            pos = 0
            for earlier in reversed(wanted[:i]):
                if earlier in items:
                    pos = items.index(earlier) + 1
                    break
            if pos >= len(items):
                requests.append(
                    {
                        "appendDimension": {
                            "sheetId": self.sheet_id,
                            "dimension": dimension,
                            "length": 1,
                        }
                    }
                )
            else:
                requests.append(
                    {
                        "insertDimension": {
                            "range": {
                                "sheetId": self.sheet_id,
                                "dimension": dimension,
                                "startIndex": pos,
                                "endIndex": pos + 1,
                            },
                            "inheritFromBefore": pos > 0,
                        }
                    }
                )
            items.insert(pos, key)
            requests.append(_metadata(key, _dimension_location(self.sheet_id, dimension, pos)))


def _find_sheet(layout: FileLayout, key: str) -> SheetInfo | None:
    ids = {m.sheet_id for m in layout.metadata if m.key == key and m.dimension is None}
    for sheet in layout.sheets:
        if sheet.sheet_id in ids:
            return sheet
    return None


def _indexed(
    layout: FileLayout, sheet: SheetInfo, dimension: str, keys: frozenset[str], size: int
) -> list[tuple[str, str] | None]:
    """The key at each index of one dimension (the lowest index wins for duplicates)."""
    items: list[tuple[str, str] | None] = [None] * size
    seen: set[tuple[str, str]] = set()
    entries = sorted(
        (m for m in layout.metadata if m.sheet_id == sheet.sheet_id and m.dimension == dimension),
        key=lambda m: m.index or 0,
    )
    for m in entries:
        key = (m.key, m.value)
        if m.key in keys and m.index is not None and m.index < size and key not in seen:
            seen.add(key)
            items[m.index] = key
    return items


def plan_update(workbook: Workbook, layout: FileLayout) -> list[dict[str, Any]]:
    requests: list[dict[str, Any]] = []
    next_id = max((s.sheet_id for s in layout.sheets), default=0) + 1

    # --- read-me tab
    readme = _find_sheet(layout, README_SHEET)
    if readme is None:
        title = _unique_title(README_TITLE, (s.title for s in layout.sheets))
        readme = SheetInfo(next_id, title, README_ROWS, 2)
        next_id += 1
        requests.append(
            {
                "addSheet": {
                    "properties": {
                        "sheetId": readme.sheet_id,
                        "title": readme.title,
                        "index": 0,
                        "gridProperties": {"rowCount": README_ROWS, "columnCount": 2},
                    }
                }
            }
        )
        requests.append(_metadata((README_SHEET, FLAG), {"sheetId": readme.sheet_id}))

    # --- table tab
    existing = _find_sheet(layout, TABLE_SHEET)
    others = [s.title for s in layout.sheets if existing is None or s.sheet_id != existing.sheet_id]
    if existing is None:
        others.append(readme.title)
    title = _unique_title(workbook.title, others)
    column_keys = [c.key for c in workbook.columns]
    row_keys: list[RowKey] = [HEADER_ROW_KEY, *((MONTH_ROW, m) for m in workbook.months)]
    if existing is None:
        sheet_id = next_id
        requests.append(
            {
                "addSheet": {
                    "properties": {
                        "sheetId": sheet_id,
                        "title": title,
                        "index": 1,
                        "gridProperties": {
                            "rowCount": len(row_keys),
                            "columnCount": len(column_keys),
                            "frozenRowCount": 1,
                            "frozenColumnCount": 1,
                        },
                    }
                }
            }
        )
        requests.append(_metadata((TABLE_SHEET, FLAG), {"sheetId": sheet_id}))
        for i, ckey in enumerate(column_keys):
            requests.append(_metadata(ckey, _dimension_location(sheet_id, "COLUMNS", i)))
        for i, rkey in enumerate(row_keys):
            requests.append(_metadata(rkey, _dimension_location(sheet_id, "ROWS", i)))
        new_columns: list[ColumnKey | None] = list(column_keys)
        new_rows: list[RowKey | None] = list(row_keys)
        table = _Table(sheet_id, new_columns, new_rows)
    else:
        if existing.title != title:
            requests.append(
                {
                    "updateSheetProperties": {
                        "properties": {"sheetId": existing.sheet_id, "title": title},
                        "fields": "title",
                    }
                }
            )
        table = _Table(
            existing.sheet_id,
            _indexed(layout, existing, "COLUMNS", COLUMN_KEYS, existing.column_count),
            _indexed(layout, existing, "ROWS", ROW_KEYS, existing.row_count),
        )
        table.ensure(requests, "COLUMNS", column_keys)
        table.ensure(requests, "ROWS", row_keys)

    _write_table(requests, workbook, table)
    _protect(requests, layout, workbook, table)
    _write_readme(requests, workbook, readme, title)
    return requests


def _known_at(workbook: Workbook, table: _Table) -> dict[int, Column]:
    return {
        i: workbook.known[key]
        for i, key in enumerate(table.columns)
        if key is not None and key in workbook.known
    }


def _write_table(requests: list[dict[str, Any]], workbook: Workbook, table: _Table) -> None:
    sid = table.sheet_id
    columns = _known_at(workbook, table)
    header_row = table.rows.index(HEADER_ROW_KEY)

    for run in _runs(columns):
        cells = []
        for i in run:
            column = columns[i]
            cells.append(
                {
                    "userEnteredValue": {"stringValue": column.header},
                    "userEnteredFormat": {
                        "backgroundColor": _colour(HEADER_COLOURS[column.kind]),
                        "textFormat": {
                            "bold": True,
                            "foregroundColor": _colour(WHITE if column.kind == "month" else BLACK),
                        },
                    },
                }
            )
        requests.append(
            {
                "updateCells": {
                    "start": {"sheetId": sid, "rowIndex": header_row, "columnIndex": run[0]},
                    "rows": [{"values": cells}],
                    "fields": "userEnteredValue,userEnteredFormat.backgroundColor,"
                    "userEnteredFormat.textFormat",
                }
            }
        )

    app_columns = [i for i, c in columns.items() if c.kind in APP_KINDS]
    for r, rkey in enumerate(table.rows):
        if rkey is None or rkey[0] != MONTH_ROW:
            continue
        month = rkey[1]
        amounts = workbook.values.get(month, {})
        for run in _runs(app_columns):
            cells = []
            for i in run:
                column = columns[i]
                if column.kind == "month":
                    cells.append(
                        {
                            "userEnteredValue": {"numberValue": _month_serial(month)},
                            "userEnteredFormat": {
                                "numberFormat": {"type": "DATE", "pattern": MONTH_FORMAT}
                            },
                        }
                    )
                else:
                    cents = amounts.get(column.key, 0)
                    cells.append(
                        {
                            "userEnteredValue": {"numberValue": round(cents / 100, 2)},
                            "userEnteredFormat": {
                                "numberFormat": {"type": "NUMBER", "pattern": EURO_FORMAT}
                            },
                        }
                    )
            requests.append(
                {
                    "updateCells": {
                        "start": {"sheetId": sid, "rowIndex": r, "columnIndex": run[0]},
                        "rows": [{"values": cells}],
                        "fields": "userEnteredValue,userEnteredFormat.numberFormat",
                    }
                }
            )

    # Manual columns: a pale fill below the header shows where members type.
    manual = [i for i, c in columns.items() if c.kind == "manual"]
    for run in _runs(manual):
        requests.append(
            {
                "repeatCell": {
                    "range": {
                        "sheetId": sid,
                        "startRowIndex": header_row + 1,
                        "endRowIndex": len(table.rows),
                        "startColumnIndex": run[0],
                        "endColumnIndex": run[-1] + 1,
                    },
                    "cell": {"userEnteredFormat": {"backgroundColor": _colour(MANUAL_FILL)}},
                    "fields": "userEnteredFormat.backgroundColor",
                }
            }
        )


def _protect(
    requests: list[dict[str, Any]], layout: FileLayout, workbook: Workbook, table: _Table
) -> None:
    """Warning-only protection of the header row and the app's columns, replaced each time."""
    for pr in layout.protected_ranges:
        if pr.description == PROTECTION:
            requests.append({"deleteProtectedRange": {"protectedRangeId": pr.protected_range_id}})
    header_row = table.rows.index(HEADER_ROW_KEY)
    ranges: list[dict[str, Any]] = [
        {"sheetId": table.sheet_id, "startRowIndex": header_row, "endRowIndex": header_row + 1}
    ]
    columns = _known_at(workbook, table)
    for run in _runs(i for i, c in columns.items() if c.kind in APP_KINDS):
        ranges.append(
            {
                "sheetId": table.sheet_id,
                "startRowIndex": header_row + 1,
                "startColumnIndex": run[0],
                "endColumnIndex": run[-1] + 1,
            }
        )
    for grid_range in ranges:
        requests.append(
            {
                "addProtectedRange": {
                    "protectedRange": {
                        "range": grid_range,
                        "description": PROTECTION,
                        "warningOnly": True,
                    }
                }
            }
        )


def _write_readme(
    requests: list[dict[str, Any]], workbook: Workbook, readme: SheetInfo, title: str
) -> None:
    lines = readme_lines(workbook, title)
    if readme.row_count < len(lines):
        requests.append(
            {
                "appendDimension": {
                    "sheetId": readme.sheet_id,
                    "dimension": "ROWS",
                    "length": len(lines) - readme.row_count,
                }
            }
        )
    requests.append(
        {
            "updateCells": {
                "start": {"sheetId": readme.sheet_id, "rowIndex": 0, "columnIndex": 0},
                "rows": [
                    {
                        "values": [
                            {
                                "userEnteredValue": {"stringValue": line},
                                "userEnteredFormat": {"textFormat": {"bold": i == 0}},
                            }
                        ]
                    }
                    for i, line in enumerate(lines)
                ],
                "fields": "userEnteredValue,userEnteredFormat.textFormat.bold",
            }
        }
    )
