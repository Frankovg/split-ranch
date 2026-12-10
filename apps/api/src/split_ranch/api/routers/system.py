"""Health, readiness and public client config."""

from fastapi import APIRouter
from fastapi.responses import JSONResponse
from sqlalchemy import text

from split_ranch.api.deps import SessionDep, SettingsDep
from split_ranch.schemas.system import ConfigRead, FeaturesRead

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
def config(settings: SettingsDep) -> ConfigRead:
    return ConfigRead(
        min_app_version=settings.min_app_version,
        features=FeaturesRead(
            sheets=settings.sheets_enabled,
            push=settings.push_enabled,
            assistant=settings.assistant_enabled,
            voice=settings.voice_enabled,
        ),
    )
