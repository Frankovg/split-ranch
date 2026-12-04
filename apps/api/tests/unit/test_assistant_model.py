"""`AnthropicModel` against a recorded SSE response replayed through the real SDK."""

import asyncio
import json
from typing import Any

import anthropic
import httpx2
import pytest

from split_ranch.assistant.model import AnthropicModel, RoundEnd, TextDelta, UpstreamError
from split_ranch.core.settings import Settings


def _sse(*events: dict[str, Any]) -> bytes:
    return "".join(f"event: {e['type']}\ndata: {json.dumps(e)}\n\n" for e in events).encode()


RECORDED = _sse(
    {
        "type": "message_start",
        "message": {
            "id": "msg_1",
            "type": "message",
            "role": "assistant",
            "model": "claude-haiku-5-5",
            "content": [],
            "stop_reason": None,
            "stop_sequence": None,
            "usage": {"input_tokens": 120, "output_tokens": 1},
        },
    },
    {
        "type": "content_block_start",
        "index": 0,
        "content_block": {"type": "thinking", "thinking": "", "signature": ""},
    },
    {
        "type": "content_block_delta",
        "index": 0,
        "delta": {"type": "signature_delta", "signature": "s1"},
    },
    {"type": "content_block_stop", "index": 0},
    {"type": "content_block_start", "index": 1, "content_block": {"type": "text", "text": ""}},
    {"type": "content_block_delta", "index": 1, "delta": {"type": "text_delta", "text": "Miro "}},
    {"type": "content_block_delta", "index": 1, "delta": {"type": "text_delta", "text": "eso."}},
    {"type": "content_block_stop", "index": 1},
    {
        "type": "content_block_start",
        "index": 2,
        "content_block": {"type": "tool_use", "id": "toolu_1", "name": "get_balance", "input": {}},
    },
    {
        "type": "content_block_delta",
        "index": 2,
        "delta": {"type": "input_json_delta", "partial_json": "{}"},
    },
    {"type": "content_block_stop", "index": 2},
    {
        "type": "message_delta",
        "delta": {"stop_reason": "tool_use", "stop_sequence": None},
        "usage": {"output_tokens": 30},
    },
    {"type": "message_stop"},
)


def _model(handler: Any) -> AnthropicModel:
    settings = Settings(anthropic_api_key="test-key", ai_effort="low")
    client = anthropic.DefaultAsyncHttpxClient(transport=httpx2.MockTransport(handler))
    return AnthropicModel(settings, http_client=client)


async def _collect(model: AnthropicModel) -> list[Any]:
    tools = [{"name": "get_balance", "description": "x", "input_schema": {"type": "object"}}]
    events = [
        e
        async for e in model.stream_round(
            system=[{"type": "text", "text": "rules"}],
            messages=[{"role": "user", "content": [{"type": "text", "text": "hola"}]}],
            tools=tools,
        )
    ]
    await model.close()
    return events


def test_streams_text_then_the_whole_response() -> None:
    sent: list[dict[str, Any]] = []

    def handler(request: httpx2.Request) -> httpx2.Response:
        sent.append(json.loads(request.content))
        return httpx2.Response(200, headers={"content-type": "text/event-stream"}, content=RECORDED)

    events = asyncio.run(_collect(_model(handler)))
    assert events[:2] == [TextDelta(1, "Miro "), TextDelta(1, "eso.")]
    end = events[2]
    assert isinstance(end, RoundEnd) and end.stop_reason == "tool_use"
    assert [b.type for b in end.content] == ["thinking", "text", "tool_use"]
    assert end.content[2].name == "get_balance" and end.content[2].input == {}
    assert end.usage["input_tokens"] == 120 and end.usage["output_tokens"] == 30
    body = sent[0]
    assert body["model"] == "claude-haiku-5-5" and body["stream"] is True
    assert body["output_config"] == {"effort": "low"} and "thinking" not in body


def test_api_errors_become_upstream_errors() -> None:
    def handler(request: httpx2.Request) -> httpx2.Response:
        return httpx2.Response(
            400, json={"type": "error", "error": {"type": "invalid_request_error", "message": "x"}}
        )

    with pytest.raises(UpstreamError):
        asyncio.run(_collect(_model(handler)))
