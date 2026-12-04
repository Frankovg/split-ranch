"""AI assistant (docs/07): one streamed answer per user message, and voice to text."""

import asyncio
import time
from collections.abc import AsyncGenerator
from pathlib import PurePath
from typing import Annotated, Literal

import anyio
import structlog
from fastapi import APIRouter, File, Form, Request, UploadFile
from fastapi.responses import StreamingResponse
from starlette.concurrency import run_in_threadpool
from starlette.types import Receive, Scope, Send

from split_ranch.api.deps import GroupActorDep, SessionDep, SettingsDep
from split_ranch.assistant import protocol
from split_ranch.assistant.agent import UPSTREAM_ERROR, run_turn
from split_ranch.assistant.context import GroupContext, load_context
from split_ranch.assistant.messages import AssistantMessagesIn, to_model_messages
from split_ranch.assistant.model import ModelClient, UpstreamError
from split_ranch.assistant.transcriber import Transcriber
from split_ranch.core.errors import AppError, ServiceUnavailable, Unprocessable
from split_ranch.schemas.assistant import TranscriptRead

log = structlog.get_logger(__name__)

router = APIRouter(prefix="/groups/{group_id}/assistant", tags=["assistant"])

# Seconds without a chunk before a keep-alive comment is sent.
KEEPALIVE_SECONDS = 15.0


class UIStreamResponse(StreamingResponse):
    """Closes its stream when the response ends, the client gone included.

    Starlette leaves an abandoned async generator to the garbage collector, and with it the
    open Anthropic stream and the turn's log line.
    """

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        try:
            await super().__call__(scope, receive, send)
        finally:
            aclose = getattr(self.body_iterator, "aclose", None)
            if aclose is not None:
                await aclose()


async def _next_chunk(turn: AsyncGenerator[protocol.Chunk, None]) -> protocol.Chunk:
    return await anext(turn)


async def ui_frames(
    first: protocol.Chunk, turn: AsyncGenerator[protocol.Chunk, None]
) -> AsyncGenerator[str, None]:
    """The turn's chunks as SSE frames, a keep-alive comment in each long silence.

    The next chunk is awaited in its own task, so a keep-alive never cancels the turn.
    """
    pending: asyncio.Task[protocol.Chunk] | None = None
    try:
        yield protocol.encode(first)
        while True:
            pending = asyncio.create_task(_next_chunk(turn))
            while not (await asyncio.wait({pending}, timeout=KEEPALIVE_SECONDS))[0]:
                yield protocol.KEEPALIVE
            try:
                chunk = pending.result()
            except StopAsyncIteration:
                break
            except Exception:
                # The status line is gone: report it in the stream instead.
                log.exception("assistant_stream_failed")
                yield protocol.encode(protocol.error("internal_error"))
                break
            yield protocol.encode(chunk)
        yield protocol.DONE
    finally:
        # Closed early (the client went away): stop the turn now. Shielded, since the
        # caller's cancel scope may already be cancelled.
        with anyio.CancelScope(shield=True):
            if pending is not None and not pending.done():
                pending.cancel()
                await asyncio.wait({pending})
            await turn.aclose()


@router.post(
    "/messages",
    response_class=UIStreamResponse,
    responses={
        200: {
            "description": "AI SDK UI message stream (Server-Sent Events)",
            "content": {protocol.MEDIA_TYPE: {"schema": {"type": "string"}}},
        }
    },
)
async def post_message(
    request: Request,
    data: AssistantMessagesIn,
    actor: GroupActorDep,
    session: SessionDep,
    settings: SettingsDep,
) -> UIStreamResponse:
    model: ModelClient | None = request.app.state.assistant_model
    if model is None:
        raise ServiceUnavailable("The assistant is not configured", code="assistant_unavailable")
    messages = to_model_messages(data.messages)
    ctx = await run_in_threadpool(load_context, session, actor, data.locale, data.source)
    # The request's session would stay open (a pooled connection held) until the stream
    # ends: close it now; each tool call opens its own.
    await run_in_threadpool(session.close)

    turn = run_turn(
        model,
        ctx,
        messages,
        request.app.state.session_factory,
        max_rounds=settings.ai_max_tool_rounds,
        source=data.source,
    )
    try:
        first = await anext(turn)
    except UpstreamError as exc:
        raise AppError("The assistant could not answer", status=502, code=UPSTREAM_ERROR) from exc

    return UIStreamResponse(
        ui_frames(first, turn), media_type=protocol.MEDIA_TYPE, headers=protocol.STREAM_HEADERS
    )


# 60 s of speech at 32 kbps is about 240 KB: 2 MB leaves room for other encoders.
MAX_AUDIO_BYTES = 2 * 1024 * 1024
# Below this there is no speech worth sending (an accidental tap).
MIN_AUDIO_BYTES = 1024
# Formats Whisper takes, by extension: the type sent on to Groq.
AUDIO_TYPES = {
    ".m4a": "audio/mp4",
    ".mp4": "audio/mp4",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
    ".webm": "audio/webm",
    ".ogg": "audio/ogg",
    ".flac": "audio/flac",
}
# The app's part type comes from Android's extension table, which may have none.
GENERIC_TYPES = {"", "application/octet-stream"}


def stt_prompt(ctx: GroupContext) -> str:
    """Names Whisper should spell right: the group's members and categories."""
    names = [m.name for m in ctx.members if m.name and m.active]
    names += list(ctx.categories.values())
    return ", ".join(names)


@router.post("/transcribe")
async def transcribe(
    request: Request,
    file: Annotated[UploadFile, File(description="Recorded speech (m4a, at most 2 MB)")],
    locale: Annotated[Literal["es", "en"], Form()],
    actor: GroupActorDep,
    session: SessionDep,
) -> TranscriptRead:
    transcriber: Transcriber | None = request.app.state.transcriber
    if transcriber is None:
        raise ServiceUnavailable("Voice input is not configured", code="voice_unavailable")
    extension = PurePath(file.filename or "").suffix.lower()
    declared = (file.content_type or "").lower()
    if extension not in AUDIO_TYPES or not (
        declared.startswith(("audio/", "video/mp4")) or declared in GENERIC_TYPES
    ):
        raise Unprocessable("Unsupported audio format", code="invalid_request")
    audio = await file.read(MAX_AUDIO_BYTES + 1)
    if len(audio) > MAX_AUDIO_BYTES:
        raise AppError("Recording too long", status=413, code="audio_too_large")
    if len(audio) < MIN_AUDIO_BYTES:
        raise Unprocessable("Recording too short", code="audio_too_short")
    ctx = await run_in_threadpool(load_context, session, actor, locale)
    # Do not hold a pooled connection while Groq answers.
    await run_in_threadpool(session.close)

    started = time.perf_counter()
    try:
        text = await transcriber.transcribe(
            audio,
            filename=f"voice{extension}",
            content_type=AUDIO_TYPES[extension],
            language=locale,
            prompt=stt_prompt(ctx),
        )
    except UpstreamError as exc:
        log.warning("transcribe_failed", model=transcriber.model, error=str(exc))
        raise AppError(
            "The recording could not be transcribed", status=502, code=UPSTREAM_ERROR
        ) from exc
    # Never the text or the audio: only sizes and timing.
    log.info(
        "transcribed",
        model=transcriber.model,
        audio_bytes=len(audio),
        chars=len(text),
        duration_ms=round((time.perf_counter() - started) * 1000, 1),
    )
    return TranscriptRead(text=text)
