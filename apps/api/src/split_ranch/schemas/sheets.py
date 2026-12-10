"""Google Sheets link of a group (docs/06)."""

from datetime import datetime
from typing import Literal

from pydantic import Field

from split_ranch.schemas.common import Id, ReadModel, StrictModel

# Code of the last update's error:
# - access_lost: the file was deleted or unshared from the service account (reconnect).
# - google_error: Google failed or did not answer (try again later).
# - share_failed: the totals were written, but sharing with a member or unsharing a member
#   who left failed (the owner may have stopped editors from sharing).
SheetsError = Literal["access_lost", "google_error", "share_failed"]


class SheetsConnect(StrictModel):
    # One-time Google access token with the `drive.file` scope, from the member's device.
    # Used for this request only: never stored or logged.
    access_token: str = Field(min_length=1, max_length=4096)


class SheetsRead(ReadModel):
    spreadsheet_url: str
    # Member who created the file (it lives in their Drive), also after they leave.
    owner_member_id: Id | None
    # Last update that wrote the totals.
    synced_at: datetime | None
    error: SheetsError | None
