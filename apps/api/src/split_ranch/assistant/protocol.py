"""The AI SDK *UI message stream* protocol (v1): one JSON chunk per Server-Sent Event.

The app reads it with `useChat` + `DefaultChatTransport`; the response must carry the
`x-vercel-ai-ui-message-stream: v1` header. Only the chunk types used here are written:
`start`, `text-start` / `text-delta` / `text-end`, `data-*`, `error`, `finish`, then the
`[DONE]` terminator, with `KEEPALIVE` comments in long silences.
"""

import json
from typing import Any

STREAM_HEADERS = {
    "x-vercel-ai-ui-message-stream": "v1",
    "Cache-Control": "no-cache",
    # Tells proxies (Render's included) not to buffer the stream.
    "X-Accel-Buffering": "no",
}
MEDIA_TYPE = "text/event-stream"
DONE = "data: [DONE]\n\n"
# An SSE comment: parsers (the app's included) skip it, but proxies see traffic while the
# model thinks or a tool runs and no text arrives for a while.
KEEPALIVE = ": keep-alive\n\n"

Chunk = dict[str, Any]


def encode(chunk: Chunk) -> str:
    """One SSE event; compact JSON keeps the frames small and the tests exact."""
    return f"data: {json.dumps(chunk, separators=(',', ':'), ensure_ascii=False)}\n\n"


def start(message_id: str) -> Chunk:
    return {"type": "start", "messageId": message_id}


def text_start(part_id: str) -> Chunk:
    return {"type": "text-start", "id": part_id}


def text_delta(part_id: str, delta: str) -> Chunk:
    return {"type": "text-delta", "id": part_id, "delta": delta}


def text_end(part_id: str) -> Chunk:
    return {"type": "text-end", "id": part_id}


def data(name: str, payload: dict[str, Any], *, part_id: str | None = None) -> Chunk:
    """A `data-<name>` part kept in the message (charts, proposals)."""
    chunk: Chunk = {"type": f"data-{name}", "data": payload}
    if part_id is not None:
        chunk["id"] = part_id
    return chunk


def transient(name: str, payload: dict[str, Any]) -> Chunk:
    """A `data-<name>` part the app only sees in `onData` (not kept in the message)."""
    return {"type": f"data-{name}", "data": payload, "transient": True}


def error(code: str) -> Chunk:
    """The error part carries a code, never a sentence: the app maps it to i18n."""
    return {"type": "error", "errorText": code}


def finish() -> Chunk:
    return {"type": "finish"}
