"""In-memory Google Sheets and Drive for tests (implements `SheetsGateway`).

A sheet is a list of row objects and a list of column objects; cells are keyed by the
pair of objects, and developer metadata hangs on the objects. So inserting, deleting or
moving a row or column carries its metadata and cells along, as in Google Sheets. Only the
`batchUpdate` requests the app sends are supported; any other one fails the test.
"""

import itertools
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any

from split_ranch.integrations.google_sheets import (
    DRIVE_FILE_SCOPE,
    FileLayout,
    GoogleApiError,
    GoogleTokenInfo,
    InvalidGoogleToken,
    Metadata,
    Permission,
    ProtectedRange,
    SheetInfo,
)

_ids = itertools.count(1)

SERVICE_ACCOUNT = "splitranch@project.iam.gserviceaccount.com"


@dataclass(eq=False)
class Line:
    """A row or a column."""

    id: int = field(default_factory=lambda: next(_ids))
    metadata: list[tuple[str, str]] = field(default_factory=list)


@dataclass
class Cell:
    value: Any = None
    number_format: str | None = None
    background: tuple[float, float, float] | None = None
    bold: bool | None = None


@dataclass(eq=False)
class FakeSheet:
    sheet_id: int
    title: str
    rows: list[Line]
    columns: list[Line]
    metadata: list[tuple[str, str]] = field(default_factory=list)
    cells: dict[tuple[int, int], Cell] = field(default_factory=dict)
    protected: dict[int, str] = field(default_factory=dict)
    frozen_rows: int = 0

    def cell(self, r: int, c: int) -> Cell:
        return self.cells.setdefault((self.rows[r].id, self.columns[c].id), Cell())

    def value(self, r: int, c: int) -> Any:
        found = self.cells.get((self.rows[r].id, self.columns[c].id))
        return found.value if found else None

    def grid(self) -> list[list[Any]]:
        return [[self.value(r, c) for c in range(len(self.columns))] for r in range(len(self.rows))]


@dataclass
class FakeFile:
    owner: str
    title: str
    locale: str
    time_zone: str
    sheets: list[FakeSheet]
    permissions: dict[str, tuple[str, str]] = field(default_factory=dict)  # id -> (email, role)

    def sheet(self, sheet_id: int) -> FakeSheet:
        return next(s for s in self.sheets if s.sheet_id == sheet_id)

    def by_title(self, title: str) -> FakeSheet:
        return next(s for s in self.sheets if s.title == title)

    def tagged(self, key: str) -> FakeSheet:
        return next(s for s in self.sheets if any(k == key for k, _ in s.metadata))

    def editors(self) -> set[str]:
        return {email for email, role in self.permissions.values() if role == "writer"}


def _lines(n: int) -> list[Line]:
    return [Line() for _ in range(n)]


def _number(value: Any) -> Any:
    if "numberValue" in value:
        return value["numberValue"]
    return value.get("stringValue")


class FakeGoogle:
    def __init__(self) -> None:
        self.files: dict[str, FakeFile] = {}
        # access token -> (email, audience ok, scopes)
        self.tokens: dict[str, tuple[str, frozenset[str]]] = {}
        self.fail_next: dict[str, GoogleApiError] = {}
        self.calls: list[str] = []
        self._file_ids = itertools.count(1)
        self._perm_ids = itertools.count(1)

    # ------------------------------------------------------------ helpers

    def grant(self, token: str, email: str, scopes: Sequence[str] = (DRIVE_FILE_SCOPE,)) -> None:
        self.tokens[token] = (email, frozenset(scopes))

    def fail(self, call: str, status: int | None = 500) -> None:
        """The next call of that name raises GoogleApiError(status)."""
        self.fail_next[call] = GoogleApiError(status, "failed on purpose")

    def _call(self, name: str) -> None:
        self.calls.append(name)
        if name in self.fail_next:
            raise self.fail_next.pop(name)

    def file(self, file_id: str | None = None) -> FakeFile:
        if file_id is None:
            assert len(self.files) == 1, self.files.keys()
            return next(iter(self.files.values()))
        return self.files[file_id]

    def _file(self, file_id: str, token: str | None) -> FakeFile:
        found = self.files.get(file_id)
        if found is None:
            raise GoogleApiError(404, "File not found")
        if token is None and SERVICE_ACCOUNT not in found.editors():
            raise GoogleApiError(403, "The caller does not have permission")
        return found

    # ------------------------------------------------------------ SheetsGateway

    @property
    def service_account_email(self) -> str:
        return SERVICE_ACCOUNT

    def verify_user_token(self, access_token: str) -> GoogleTokenInfo:
        self._call("verify_user_token")
        if access_token not in self.tokens:
            raise InvalidGoogleToken("unknown token")
        email, scopes = self.tokens[access_token]
        if DRIVE_FILE_SCOPE not in scopes:
            raise InvalidGoogleToken("The access token lacks the drive.file scope")
        return GoogleTokenInfo(email=email, scopes=scopes)

    def create_spreadsheet(
        self,
        access_token: str,
        *,
        title: str,
        locale: str,
        time_zone: str,
        readme_title: str,
        readme_metadata_key: str,
    ) -> str:
        self._call("create_spreadsheet")
        email, _ = self.tokens[access_token]
        file_id = f"file-{next(self._file_ids)}"
        readme = FakeSheet(0, readme_title, _lines(1000), _lines(26), [(readme_metadata_key, "1")])
        f = FakeFile(email, title, locale, time_zone, [readme])
        f.permissions[f"p{next(self._perm_ids)}"] = (email, "owner")
        self.files[file_id] = f
        return file_id

    def share(
        self, file_id: str, email: str, *, notify: bool, access_token: str | None = None
    ) -> None:
        self._call("share")
        f = self._file(file_id, access_token)
        if email not in {e for e, _ in f.permissions.values()}:
            f.permissions[f"p{next(self._perm_ids)}"] = (email, "writer")

    def list_permissions(self, file_id: str) -> list[Permission]:
        self._call("list_permissions")
        f = self._file(file_id, None)
        return [Permission(pid, email, role) for pid, (email, role) in f.permissions.items()]

    def delete_permission(self, file_id: str, permission_id: str) -> None:
        self._call("delete_permission")
        f = self._file(file_id, None)
        del f.permissions[permission_id]

    def read_layout(self, file_id: str) -> FileLayout:
        self._call("read_layout")
        f = self._file(file_id, None)
        sheets: list[SheetInfo] = []
        metadata: list[Metadata] = []
        protected: list[ProtectedRange] = []
        for s in f.sheets:
            sheets.append(SheetInfo(s.sheet_id, s.title, len(s.rows), len(s.columns)))
            metadata += [Metadata(k, v, s.sheet_id) for k, v in s.metadata]
            for dimension, lines in (("ROWS", s.rows), ("COLUMNS", s.columns)):
                for i, line in enumerate(lines):
                    metadata += [Metadata(k, v, s.sheet_id, dimension, i) for k, v in line.metadata]
            protected += [ProtectedRange(pid, d) for pid, d in s.protected.items()]
        return FileLayout(sheets, metadata, protected)

    def batch_update(self, file_id: str, requests: Sequence[Mapping[str, Any]]) -> None:
        self._call("batch_update")
        f = self._file(file_id, None)
        for request in requests:
            ((kind, body),) = request.items()
            getattr(self, f"_{kind}")(f, body)

    # ------------------------------------------------------------ batchUpdate requests

    def _addSheet(self, f: FakeFile, body: Mapping[str, Any]) -> None:
        props = body["properties"]
        assert props["title"].casefold() not in {s.title.casefold() for s in f.sheets}
        assert props["sheetId"] not in {s.sheet_id for s in f.sheets}
        grid = props.get("gridProperties", {})
        sheet = FakeSheet(
            props["sheetId"],
            props["title"],
            _lines(grid.get("rowCount", 1000)),
            _lines(grid.get("columnCount", 26)),
            frozen_rows=grid.get("frozenRowCount", 0),
        )
        f.sheets.insert(props.get("index", len(f.sheets)), sheet)

    def _createDeveloperMetadata(self, f: FakeFile, body: Mapping[str, Any]) -> None:
        meta = body["developerMetadata"]
        entry = (meta["metadataKey"], meta["metadataValue"])
        location = meta["location"]
        if "sheetId" in location:
            f.sheet(location["sheetId"]).metadata.append(entry)
            return
        dim = location["dimensionRange"]
        assert dim["endIndex"] == dim["startIndex"] + 1
        sheet = f.sheet(dim["sheetId"])
        lines = sheet.rows if dim["dimension"] == "ROWS" else sheet.columns
        lines[dim["startIndex"]].metadata.append(entry)

    def _insertDimension(self, f: FakeFile, body: Mapping[str, Any]) -> None:
        rng = body["range"]
        sheet = f.sheet(rng["sheetId"])
        lines = sheet.rows if rng["dimension"] == "ROWS" else sheet.columns
        assert 0 <= rng["startIndex"] < len(lines), "insertDimension past the end"
        for i in range(rng["startIndex"], rng["endIndex"]):
            lines.insert(i, Line())

    def _appendDimension(self, f: FakeFile, body: Mapping[str, Any]) -> None:
        sheet = f.sheet(body["sheetId"])
        lines = sheet.rows if body["dimension"] == "ROWS" else sheet.columns
        lines.extend(_lines(body["length"]))

    def _updateSheetProperties(self, f: FakeFile, body: Mapping[str, Any]) -> None:
        assert body["fields"] == "title"
        f.sheet(body["properties"]["sheetId"]).title = body["properties"]["title"]

    def _updateCells(self, f: FakeFile, body: Mapping[str, Any]) -> None:
        start = body["start"]
        sheet = f.sheet(start["sheetId"])
        for dr, row in enumerate(body["rows"]):
            for dc, data in enumerate(row["values"]):
                r, c = start["rowIndex"] + dr, start["columnIndex"] + dc
                assert r < len(sheet.rows) and c < len(sheet.columns), "write outside the grid"
                cell = sheet.cell(r, c)
                if "userEnteredValue" in data:
                    cell.value = _number(data["userEnteredValue"])
                fmt = data.get("userEnteredFormat", {})
                if "numberFormat" in fmt:
                    cell.number_format = fmt["numberFormat"]["pattern"]
                if "backgroundColor" in fmt:
                    bg = fmt["backgroundColor"]
                    cell.background = (bg["red"], bg["green"], bg["blue"])
                if "bold" in fmt.get("textFormat", {}):
                    cell.bold = fmt["textFormat"]["bold"]

    def _repeatCell(self, f: FakeFile, body: Mapping[str, Any]) -> None:
        rng = body["range"]
        sheet = f.sheet(rng["sheetId"])
        bg = body["cell"]["userEnteredFormat"]["backgroundColor"]
        for r in range(rng["startRowIndex"], rng["endRowIndex"]):
            for c in range(rng["startColumnIndex"], rng["endColumnIndex"]):
                sheet.cell(r, c).background = (bg["red"], bg["green"], bg["blue"])

    def _addProtectedRange(self, f: FakeFile, body: Mapping[str, Any]) -> None:
        pr = body["protectedRange"]
        assert pr["warningOnly"] is True
        f.sheet(pr["range"]["sheetId"]).protected[next(_ids)] = pr["description"]

    def _deleteProtectedRange(self, f: FakeFile, body: Mapping[str, Any]) -> None:
        for sheet in f.sheets:
            sheet.protected.pop(body["protectedRangeId"], None)


def table_view(sheet: FakeSheet) -> dict[str, dict[str, Any]]:
    """{row label: {header: value}} of a table tab whose first row holds the headers and
    whose rows are labelled by their `splitranch.month` metadata (or "header")."""
    headers = [sheet.value(0, c) for c in range(len(sheet.columns))]
    view: dict[str, dict[str, Any]] = {}
    for r, row in enumerate(sheet.rows[1:], start=1):
        label = next((v for k, v in row.metadata if k == "splitranch.month"), f"row{r}")
        view[label] = {str(h): sheet.value(r, c) for c, h in enumerate(headers) if h is not None}
    return view
