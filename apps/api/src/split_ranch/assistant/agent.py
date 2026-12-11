"""The agent loop for one user message: stream a model round, run its tools, repeat.

Yields UI message stream chunks (`protocol`). The `start` chunk is only yielded once the
first model round has answered, so a failure to reach Anthropic surfaces as an exception
from the first `__anext__` (the route turns it into a 502 before the stream starts);
later failures become an `error` part with a code.

The caller closes the turn (`aclose`) when the client goes away: the open Anthropic
stream is closed with it and the turn is logged as `aborted`.
"""

import asyncio
import json
import time
import uuid
from collections.abc import AsyncGenerator
from contextlib import aclosing
from typing import Any

import structlog
from sqlalchemy.orm import Session, sessionmaker
from starlette.concurrency import run_in_threadpool

from split_ranch.assistant import protocol
from split_ranch.assistant.context import RULES, GroupContext, context_block
from split_ranch.assistant.model import ModelClient, RoundEnd, TextDelta, UpstreamError
from split_ranch.assistant.tools import TOOL_DEFINITIONS, run_tool

log = structlog.get_logger(__name__)

UPSTREAM_ERROR = "assistant_upstream_error"
REFUSED = "assistant_refused"
INCOMPLETE = "assistant_incomplete"


def _get(block: Any, name: str) -> Any:
    """A field of a response block: SDK objects in production, dicts in tests."""
    return block.get(name) if isinstance(block, dict) else getattr(block, name, None)


def system_prompt(ctx: GroupContext) -> list[dict[str, Any]]:
    return [
        # Rules and tools are the same for every request: cache that prefix.
        {"type": "text", "text": RULES, "cache_control": {"type": "ephemeral"}},
        {"type": "text", "text": context_block(ctx)},
    ]


async def run_turn(
    model: ModelClient,
    ctx: GroupContext,
    messages: list[dict[str, Any]],
    session_factory: sessionmaker[Session],
    *,
    max_rounds: int,
    source: str,
) -> AsyncGenerator[protocol.Chunk, None]:
    started = time.perf_counter()
    system = system_prompt(ctx)
    history = list(messages)
    usage: dict[str, int] = {}
    tools_used: list[str] = []
    rounds = 0
    outcome = "incomplete"
    is_started = False
    try:
        while rounds < max_rounds:
            rounds += 1
            text_key: int | None = None
            text_id = ""
            end: RoundEnd | None = None
            try:
                # Closed at once if the turn is: the HTTP stream to Anthropic goes with it.
                async with aclosing(
                    model.stream_round(system=system, messages=history, tools=TOOL_DEFINITIONS)
                ) as events:
                    async for event in events:
                        if not is_started:
                            is_started = True
                            yield protocol.start(uuid.uuid4().hex)
                        if isinstance(event, TextDelta):
                            if event.block != text_key:
                                if text_key is not None:
                                    yield protocol.text_end(text_id)
                                text_key, text_id = event.block, uuid.uuid4().hex
                                yield protocol.text_start(text_id)
                            yield protocol.text_delta(text_id, event.text)
                        else:
                            end = event
            except UpstreamError:
                if not is_started:
                    outcome = "upstream_error"
                    raise
                if text_key is not None:
                    yield protocol.text_end(text_id)
                outcome = "upstream_error"
                yield protocol.error(UPSTREAM_ERROR)
                return
            if text_key is not None:
                yield protocol.text_end(text_id)
            if end is None:  # pragma: no cover - a ModelClient always ends a round
                raise RuntimeError("model round ended without a final message")
            for key, value in end.usage.items():
                usage[key] = usage.get(key, 0) + value

            if end.stop_reason == "refusal":
                outcome = "refused"
                yield protocol.error(REFUSED)
                return
            if end.stop_reason in ("max_tokens", "model_context_window_exceeded"):
                outcome = "max_tokens" if end.stop_reason == "max_tokens" else "context_exceeded"
                yield protocol.error(INCOMPLETE)
                return
            tool_uses = [b for b in end.content if _get(b, "type") == "tool_use"]
            if end.stop_reason != "tool_use" or not tool_uses:
                outcome = "ok"
                yield protocol.finish()
                return
            if rounds >= max_rounds:
                # No round left to read the results: do not run the tools.
                break

            # The full content goes back unchanged (thinking blocks included).
            history.append({"role": "assistant", "content": end.content})
            results: list[dict[str, Any]] = []
            for block in tool_uses:
                name = str(_get(block, "name"))
                tools_used.append(name)
                yield protocol.transient("tool-status", {"name": name})
                result = await run_in_threadpool(
                    run_tool, session_factory, ctx, name, _get(block, "input")
                )
                for part in result.parts:
                    yield part
                results.append(
                    {
                        "type": "tool_result",
                        "tool_use_id": _get(block, "id"),
                        "content": json.dumps(result.result, ensure_ascii=False),
                        "is_error": result.is_error,
                    }
                )
            # Every result of the round in one user message.
            history.append({"role": "user", "content": results})
        outcome = "round_cap"
        yield protocol.error(INCOMPLETE)
    except (GeneratorExit, asyncio.CancelledError):
        # The client went away mid-answer.
        outcome = "aborted"
        raise
    finally:
        # Model, tokens, tools and latency; never the conversation text.
        log.info(
            "assistant_turn",
            model=model.model,
            outcome=outcome,
            source=source,
            rounds=rounds,
            tools=tools_used,
            duration_ms=round((time.perf_counter() - started) * 1000, 1),
            **usage,
        )
