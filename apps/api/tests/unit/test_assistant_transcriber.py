"""GroqTranscriber against a mocked HTTP transport: request shape and error mapping."""

import asyncio
import json

import httpx
import pytest

from split_ranch.assistant.model import UpstreamError
from split_ranch.assistant.transcriber import GroqTranscriber
from split_ranch.core.settings import Settings


def transcriber(settings: Settings, handler: httpx.MockTransport) -> GroqTranscriber:
    return GroqTranscriber(
        settings.model_copy(update={"groq_api_key": "test-key", "stt_model": "whisper-test"}),
        http_client=httpx.AsyncClient(transport=handler),
    )


def run(t: GroqTranscriber) -> str:
    async def go() -> str:
        try:
            return await t.transcribe(
                b"\x00" * 2048,
                filename="voice.m4a",
                content_type="audio/mp4",
                prompt="Juli, Franco, Luz",
            )
        finally:
            await t.close()

    return asyncio.run(go())


def test_sends_the_audio_with_the_prompt_and_no_language(settings: Settings) -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"text": " Ayer pagué 45 de luz. "})

    assert run(transcriber(settings, httpx.MockTransport(handler))) == "Ayer pagué 45 de luz."
    [request] = seen
    assert request.url.path == "/openai/v1/audio/transcriptions"
    assert request.headers["authorization"] == "Bearer test-key"
    body = request.read().decode("latin-1")
    for name, value in (
        ("model", "whisper-test"),
        ("prompt", "Juli, Franco, Luz"),
        ("response_format", "json"),
        ("temperature", "0"),
    ):
        assert f'name="{name}"\r\n\r\n{value}\r\n' in body
    assert 'filename="voice.m4a"' in body
    # Whisper detects the spoken language: the app's language must not force it.
    assert 'name="language"' not in body


@pytest.mark.parametrize("status", [401, 500])
def test_service_errors_become_upstream_errors(settings: Settings, status: int) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(status, content=json.dumps({"error": {"message": "nope"}}))

    with pytest.raises(UpstreamError):
        run(transcriber(settings, httpx.MockTransport(handler)))


def test_network_errors_become_upstream_errors(settings: Settings) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("down", request=request)

    with pytest.raises(UpstreamError):
        run(transcriber(settings, httpx.MockTransport(handler)))
