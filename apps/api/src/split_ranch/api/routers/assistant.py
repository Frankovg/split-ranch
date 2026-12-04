"""AI assistant chat (docs/07): one streamed answer per user message."""

from collections.abc import AsyncIterator

import structlog
from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse
from starlette.concurrency import run_in_threadpool

from split_ranch.api.deps import GroupActorDep, SessionDep, SettingsDep
from split_ranch.assistant import protocol
from split_ranch.assistant.agent import UPSTREAM_ERROR, run_turn
from split_ranch.assistant.context import load_context
from split_ranch.assistant.messages import AssistantMessagesIn, to_model_messages
from split_ranch.assistant.model import ModelClient, UpstreamError
from split_ranch.core.errors import AppError, ServiceUnavailable

log = structlog.get_logger(__name__)

router = APIRouter(prefix="/groups/{group_id}/assistant", tags=["assistant"])


@router.post(
    "/messages",
    response_class=StreamingResponse,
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
) -> StreamingResponse:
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

    async def frames() -> AsyncIterator[str]:
        yield protocol.encode(first)
        try:
            async for chunk in turn:
                yield protocol.encode(chunk)
        except Exception:
            # The status line is gone: report it in the stream instead.
            log.exception("assistant_stream_failed")
            yield protocol.encode(protocol.error("internal_error"))
        yield protocol.DONE

    return StreamingResponse(
        frames(), media_type=protocol.MEDIA_TYPE, headers=protocol.STREAM_HEADERS
    )
