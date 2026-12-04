"""Health, readiness and public client config."""

from typing import Any

from fastapi import APIRouter
from fastapi.responses import JSONResponse
from sqlalchemy import text

from split_ranch.api.deps import SessionDep, SettingsDep

router = APIRouter(tags=["system"])


@router.get("/healthz")
async def healthz() -> dict[str, str]:
    # async: it never waits for a worker thread, so Render's health check still answers
    # while every thread is busy (and the instance is not restarted for it).
    return {"status": "ok"}


@router.get("/readyz")
def readyz(session: SessionDep) -> JSONResponse:
    try:
        session.execute(text("SELECT 1"))
    except Exception:
        return JSONResponse({"status": "unavailable"}, status_code=503)
    return JSONResponse({"status": "ok"})


@router.get("/config")
def config(settings: SettingsDep) -> dict[str, Any]:
    return {
        "min_app_version": settings.min_app_version,
        # Google Sheets export is not built yet; push follows the server setting. The
        # assistant needs ANTHROPIC_API_KEY; voice input is not built yet (docs/07).
        "features": {
            "sheets": False,
            "push": settings.push_enabled,
            "assistant": settings.assistant_enabled,
            "voice": False,
        },
    }
