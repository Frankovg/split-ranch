"""Speech to text behind a small protocol, so tests use a fake (no network).

The audio is sent to Groq and discarded: never stored, never logged.
"""

from typing import Protocol

import groq
import httpx

from split_ranch.assistant.model import UpstreamError
from split_ranch.core.settings import Settings


class Transcriber(Protocol):
    @property
    def model(self) -> str: ...

    async def transcribe(
        self, audio: bytes, *, filename: str, content_type: str, prompt: str
    ) -> str:
        """The text said in `audio`; raises `UpstreamError` when the service fails."""
        ...


class GroqTranscriber:
    def __init__(self, settings: Settings, *, http_client: httpx.AsyncClient | None = None) -> None:
        # `http_client` lets tests answer the request without the network.
        self._client = groq.AsyncGroq(
            api_key=settings.groq_api_key,
            timeout=settings.stt_timeout_seconds,
            max_retries=1,
            http_client=http_client,
        )
        self._model = settings.stt_model

    @property
    def model(self) -> str:
        return self._model

    async def transcribe(
        self, audio: bytes, *, filename: str, content_type: str, prompt: str
    ) -> str:
        try:
            # No `language`: Whisper detects what was spoken, so the assistant answers in the
            # user's language rather than the app's.
            result = await self._client.audio.transcriptions.create(
                model=self._model,
                file=(filename, audio, content_type),
                prompt=prompt,
                response_format="json",
                temperature=0,
            )
        except groq.APIError as exc:
            raise UpstreamError(type(exc).__name__) from exc
        return result.text.strip()

    async def close(self) -> None:
        await self._client.close()
