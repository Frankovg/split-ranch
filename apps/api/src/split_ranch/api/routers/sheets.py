"""Google Sheets link of a group (docs/06)."""

from fastapi import APIRouter, Response

from split_ranch.api.deps import GroupActorDep, SessionDep, SheetsGatewayDep
from split_ranch.schemas.sheets import SheetsConnect, SheetsRead
from split_ranch.use_cases import sheets

router = APIRouter(prefix="/groups/{group_id}/sheets", tags=["sheets"])


@router.post("", status_code=201)
def connect_sheets(
    data: SheetsConnect, actor: GroupActorDep, session: SessionDep, gateway: SheetsGatewayDep
) -> SheetsRead:
    """Creates the group's spreadsheet in the caller's Drive and writes it (any member).

    `409 sheets_connected` when the group has one (unless its file was lost),
    `422 google_token_invalid` / `google_account_mismatch`, `502 google_error`,
    `503 sheets_unavailable` when the server has no Google credentials."""
    return sheets.connect(session, actor, data, gateway)


@router.post("/sync")
def sync_sheets(actor: GroupActorDep, session: SessionDep, gateway: SheetsGatewayDep) -> SheetsRead:
    """Updates the spreadsheet now (any member). A Google failure is not an HTTP error:
    it shows in `error` (with `synced_at` unchanged). `409 sheets_sync_running`."""
    return sheets.sync_now(session, actor, gateway)


@router.delete("", status_code=204)
def disconnect_sheets(actor: GroupActorDep, session: SessionDep) -> Response:
    """Forgets the spreadsheet; the file stays in its owner's Drive (owner or admin)."""
    sheets.disconnect(session, actor)
    return Response(status_code=204)
