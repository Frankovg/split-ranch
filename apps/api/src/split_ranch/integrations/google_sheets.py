"""Google Sheets and Drive REST client (docs/06).

Two identities:

- The **member's access token** (scope `drive.file`), sent once by the app to connect: it
  creates the spreadsheet in their Drive and shares it. It is checked with Google's
  `tokeninfo` first, used for that one request and never stored or logged.
- The project's **service account**, an editor of every connected spreadsheet, writes it
  afterwards. Its access token comes from a JWT signed with the account's key (RFC 7523)
  and is cached until shortly before it expires.

Each request is retried on 429, 5xx and network errors with exponential backoff, honouring
`Retry-After`; `batchUpdate` (not idempotent: a retry after an applied request would insert
the same rows twice) only on 429.
"""

import json
import random
import threading
import time
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any, Protocol

import httpx
import jwt
import structlog

log = structlog.get_logger(__name__)

TOKEN_URL = "https://oauth2.googleapis.com/token"  # noqa: S105 - an endpoint, not a secret
TOKENINFO_URL = "https://oauth2.googleapis.com/tokeninfo"
SHEETS_URL = "https://sheets.googleapis.com/v4/spreadsheets"
DRIVE_FILES_URL = "https://www.googleapis.com/drive/v3/files"

DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file"
# The service account only reaches files shared with it; `drive` lets it manage their
# permissions (share with new members, unshare members who left).
SERVICE_ACCOUNT_SCOPES = (
    "https://www.googleapis.com/auth/spreadsheets",
    "https://www.googleapis.com/auth/drive",
)

MAX_ATTEMPTS = 4
MAX_RETRY_AFTER_SECONDS = 10.0
# A cached service-account token is renewed this long before it expires.
TOKEN_MARGIN_SECONDS = 120


class GoogleApiError(Exception):
    """Google answered with an error status (after the retries), or never answered."""

    def __init__(self, status: int | None, message: str) -> None:
        super().__init__(f"Google API error {status}: {message}")
        self.status = status
        self.message = message

    @property
    def access_lost(self) -> bool:
        """The file was deleted, or the service account was unshared from it."""
        return self.status in (403, 404)


class InvalidGoogleToken(Exception):
    """The member's access token is not one of ours, lacks `drive.file`, or has expired."""


@dataclass(frozen=True)
class GoogleTokenInfo:
    email: str
    scopes: frozenset[str]


@dataclass(frozen=True)
class SheetInfo:
    sheet_id: int
    title: str
    row_count: int
    column_count: int


@dataclass(frozen=True)
class Metadata:
    """One developer metadata entry. `sheet_id` is the sheet it lives on; `dimension`
    ('ROWS' or 'COLUMNS') and `index` are set for row and column metadata only."""

    key: str
    value: str
    sheet_id: int | None
    dimension: str | None = None
    index: int | None = None


@dataclass(frozen=True)
class ProtectedRange:
    protected_range_id: int
    description: str


@dataclass(frozen=True)
class FileLayout:
    """What an update needs to know about the file: its sheets, every developer metadata
    entry and the protected ranges."""

    sheets: Sequence[SheetInfo]
    metadata: Sequence[Metadata]
    protected_ranges: Sequence[ProtectedRange] = field(default_factory=tuple)


@dataclass(frozen=True)
class Permission:
    permission_id: str
    email: str | None
    role: str


class SheetsGateway(Protocol):
    """What the use cases need from Google (a fake implements it in tests)."""

    @property
    def service_account_email(self) -> str: ...

    def verify_user_token(self, access_token: str) -> GoogleTokenInfo: ...

    def create_spreadsheet(
        self,
        access_token: str,
        *,
        title: str,
        locale: str,
        time_zone: str,
        readme_title: str,
        readme_metadata_key: str,
    ) -> str: ...

    def share(
        self, file_id: str, email: str, *, notify: bool, access_token: str | None = None
    ) -> None: ...

    def list_permissions(self, file_id: str) -> list[Permission]: ...

    def delete_permission(self, file_id: str, permission_id: str) -> None: ...

    def read_layout(self, file_id: str) -> FileLayout: ...

    def batch_update(self, file_id: str, requests: Sequence[Mapping[str, Any]]) -> None: ...


def _retry_after(response: httpx.Response) -> float | None:
    value = response.headers.get("Retry-After")
    if value is None:
        return None
    try:
        return min(float(value), MAX_RETRY_AFTER_SECONDS)
    except ValueError:
        return None


def _error_message(response: httpx.Response) -> str:
    try:
        body = response.json()
    except ValueError:
        return response.reason_phrase
    error = body.get("error") if isinstance(body, dict) else None
    if isinstance(error, dict):
        return str(error.get("message") or error.get("status") or response.reason_phrase)
    if isinstance(error, str):
        return str(body.get("error_description") or error)
    return response.reason_phrase


class GoogleSheetsClient:
    def __init__(
        self,
        *,
        service_account_json: str,
        client_ids: frozenset[str],
        timeout_seconds: float = 20.0,
        transport: httpx.BaseTransport | None = None,
        sleep: Callable[[float], None] = time.sleep,
    ) -> None:
        key = json.loads(service_account_json)
        self._sa_email: str = key["client_email"]
        self._sa_private_key: str = key["private_key"]
        self._sa_token_uri: str = key.get("token_uri") or TOKEN_URL
        self._client_ids = client_ids
        self._client = httpx.Client(timeout=httpx.Timeout(timeout_seconds), transport=transport)
        self._sleep = sleep
        self._token_lock = threading.Lock()
        self._sa_token: str | None = None
        self._sa_token_expires = 0.0

    def close(self) -> None:
        self._client.close()

    @property
    def service_account_email(self) -> str:
        return self._sa_email

    # ------------------------------------------------------------ transport

    def _send(
        self,
        method: str,
        url: str,
        *,
        token: str | None = None,
        retry_server_errors: bool = True,
        **kwargs: Any,
    ) -> httpx.Response:
        headers = {"Authorization": f"Bearer {token}"} if token else {}
        for attempt in range(1, MAX_ATTEMPTS + 1):
            last = attempt == MAX_ATTEMPTS
            try:
                response = self._client.request(method, url, headers=headers, **kwargs)
            except httpx.TransportError as exc:
                if last or not retry_server_errors:
                    raise GoogleApiError(None, type(exc).__name__) from exc
                self._backoff(attempt, None)
                continue
            retryable = response.status_code == 429 or (
                retry_server_errors and response.status_code >= 500
            )
            if response.is_success or not retryable or last:
                if not response.is_success:
                    raise GoogleApiError(response.status_code, _error_message(response))
                return response
            self._backoff(attempt, _retry_after(response))
        raise AssertionError("unreachable")  # pragma: no cover

    def _backoff(self, attempt: int, retry_after: float | None) -> None:
        delay = retry_after if retry_after is not None else 0.5 * 2 ** (attempt - 1)
        self._sleep(delay + random.uniform(0, 0.25))  # noqa: S311 - jitter, not crypto

    def _service_token(self) -> str:
        with self._token_lock:
            now = time.time()
            if self._sa_token is not None and now < self._sa_token_expires - TOKEN_MARGIN_SECONDS:
                return self._sa_token
            assertion = jwt.encode(
                {
                    "iss": self._sa_email,
                    "scope": " ".join(SERVICE_ACCOUNT_SCOPES),
                    "aud": self._sa_token_uri,
                    "iat": int(now),
                    "exp": int(now) + 3600,
                },
                self._sa_private_key,
                algorithm="RS256",
            )
            response = self._send(
                "POST",
                self._sa_token_uri,
                data={
                    "grant_type": "urn:ietf:params:oauth:grant-type:jwt-bearer",
                    "assertion": assertion,
                },
            )
            body = response.json()
            self._sa_token = str(body["access_token"])
            self._sa_token_expires = now + float(body.get("expires_in", 3600))
            return self._sa_token

    # ------------------------------------------------------------ member token

    def verify_user_token(self, access_token: str) -> GoogleTokenInfo:
        """Checks the token with Google: issued to one of our clients, with `drive.file`."""
        try:
            response = self._send("POST", TOKENINFO_URL, data={"access_token": access_token})
        except GoogleApiError as exc:
            if exc.status is not None and 400 <= exc.status < 500:
                raise InvalidGoogleToken("Google rejected the access token") from exc
            raise
        info = response.json()
        audiences = {info.get("aud"), info.get("azp")}
        if not audiences & self._client_ids:
            raise InvalidGoogleToken("The access token was issued to another app")
        scopes = frozenset(str(info.get("scope", "")).split())
        if DRIVE_FILE_SCOPE not in scopes:
            raise InvalidGoogleToken("The access token lacks the drive.file scope")
        email = info.get("email")
        if not isinstance(email, str) or not email:
            raise InvalidGoogleToken("The access token carries no email address")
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
        """Creates the file in the member's Drive with one sheet, the read-me, tagged with
        `readme_metadata_key` so updates find it. Returns the spreadsheet id."""
        response = self._send(
            "POST",
            SHEETS_URL,
            token=access_token,
            retry_server_errors=False,
            json={
                "properties": {"title": title, "locale": locale, "timeZone": time_zone},
                "sheets": [{"properties": {"sheetId": 0, "title": readme_title}}],
            },
        )
        spreadsheet_id = str(response.json()["spreadsheetId"])
        self._send(
            "POST",
            f"{SHEETS_URL}/{spreadsheet_id}:batchUpdate",
            token=access_token,
            retry_server_errors=False,
            json={
                "requests": [
                    {
                        "createDeveloperMetadata": {
                            "developerMetadata": {
                                "metadataKey": readme_metadata_key,
                                "metadataValue": "1",
                                "location": {"sheetId": 0},
                                "visibility": "DOCUMENT",
                            }
                        }
                    }
                ]
            },
        )
        return spreadsheet_id

    # ------------------------------------------------------------ Drive sharing

    def share(
        self, file_id: str, email: str, *, notify: bool, access_token: str | None = None
    ) -> None:
        """Adds `email` as an editor (with the member's token when given, else as the
        service account). `notify` sends Google's email with the link."""
        token = access_token or self._service_token()
        self._send(
            "POST",
            f"{DRIVE_FILES_URL}/{file_id}/permissions",
            token=token,
            params={"sendNotificationEmail": "true" if notify else "false"},
            json={"type": "user", "role": "writer", "emailAddress": email},
        )

    def list_permissions(self, file_id: str) -> list[Permission]:
        response = self._send(
            "GET",
            f"{DRIVE_FILES_URL}/{file_id}/permissions",
            token=self._service_token(),
            params={"fields": "permissions(id,emailAddress,role)", "pageSize": "100"},
        )
        return [
            Permission(
                permission_id=str(p["id"]),
                email=p.get("emailAddress"),
                role=str(p.get("role", "")),
            )
            for p in response.json().get("permissions", [])
        ]

    def delete_permission(self, file_id: str, permission_id: str) -> None:
        self._send(
            "DELETE",
            f"{DRIVE_FILES_URL}/{file_id}/permissions/{permission_id}",
            token=self._service_token(),
        )

    # ------------------------------------------------------------ Sheets

    def read_layout(self, file_id: str) -> FileLayout:
        token = self._service_token()
        sheets_body = self._send(
            "GET",
            f"{SHEETS_URL}/{file_id}",
            token=token,
            params={
                "fields": (
                    "sheets(properties(sheetId,title,gridProperties(rowCount,columnCount)),"
                    "protectedRanges(protectedRangeId,description))"
                )
            },
        ).json()
        metadata_body = self._send(
            "POST",
            f"{SHEETS_URL}/{file_id}/developerMetadata:search",
            token=token,
            json={"dataFilters": [{"developerMetadataLookup": {"visibility": "DOCUMENT"}}]},
        ).json()
        return parse_layout(sheets_body, metadata_body)

    def batch_update(self, file_id: str, requests: Sequence[Mapping[str, Any]]) -> None:
        if not requests:
            return
        self._send(
            "POST",
            f"{SHEETS_URL}/{file_id}:batchUpdate",
            token=self._service_token(),
            retry_server_errors=False,
            json={"requests": list(requests)},
        )


def parse_layout(sheets_body: Mapping[str, Any], metadata_body: Mapping[str, Any]) -> FileLayout:
    """Builds a FileLayout from `spreadsheets.get` and `developerMetadata.search` bodies."""
    sheets: list[SheetInfo] = []
    protected: list[ProtectedRange] = []
    for sheet in sheets_body.get("sheets", []):
        props = sheet.get("properties", {})
        grid = props.get("gridProperties", {})
        sheets.append(
            SheetInfo(
                sheet_id=int(props.get("sheetId", 0)),
                title=str(props.get("title", "")),
                row_count=int(grid.get("rowCount", 0)),
                column_count=int(grid.get("columnCount", 0)),
            )
        )
        for pr in sheet.get("protectedRanges", []):
            protected.append(
                ProtectedRange(
                    protected_range_id=int(pr["protectedRangeId"]),
                    description=str(pr.get("description", "")),
                )
            )
    metadata: list[Metadata] = []
    for match in metadata_body.get("matchedDeveloperMetadata", []):
        entry = match.get("developerMetadata", {})
        location = entry.get("location", {})
        dim = location.get("dimensionRange")
        if dim is not None:
            metadata.append(
                Metadata(
                    key=str(entry.get("metadataKey", "")),
                    value=str(entry.get("metadataValue", "")),
                    sheet_id=int(dim.get("sheetId", 0)),
                    dimension=str(dim.get("dimension")),
                    index=int(dim.get("startIndex", 0)),
                )
            )
        elif "sheetId" in location:
            metadata.append(
                Metadata(
                    key=str(entry.get("metadataKey", "")),
                    value=str(entry.get("metadataValue", "")),
                    sheet_id=int(location["sheetId"]),
                )
            )
    return FileLayout(sheets=sheets, metadata=metadata, protected_ranges=protected)
