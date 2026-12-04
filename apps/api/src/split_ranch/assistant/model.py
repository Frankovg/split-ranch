"""The model call behind a small protocol, so tests run a scripted fake (no network).

`AnthropicModel` streams one Messages API call ("round") and yields its text as it
arrives, then the whole response: its content goes back unchanged in the next round
(thinking blocks included), as the API requires within one tool-use turn.
"""

from collections.abc import AsyncGenerator
from dataclasses import dataclass, field
from typing import Any, Protocol

import anthropic

from split_ranch.core.settings import Settings


class UpstreamError(Exception):
    """Anthropic failed or timed out (after the SDK's own retries)."""


@dataclass(frozen=True)
class TextDelta:
    # Index of the text block within this round's response.
    block: int
    text: str


@dataclass(frozen=True)
class RoundEnd:
    content: list[Any]
    stop_reason: str | None
    usage: dict[str, int] = field(default_factory=dict)


RoundEvent = TextDelta | RoundEnd


class ModelClient(Protocol):
    @property
    def model(self) -> str: ...

    def stream_round(
        self,
        *,
        system: list[dict[str, Any]],
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
    ) -> AsyncGenerator[RoundEvent, None]:
        """Text deltas as they arrive, then exactly one `RoundEnd`.

        A generator, so the caller can close it (and the HTTP stream under it) early.
        """
        ...


class AnthropicModel:
    def __init__(
        self,
        settings: Settings,
        *,
        http_client: anthropic.DefaultAsyncHttpxClient | None = None,
    ) -> None:
        # `http_client` lets tests replay a recorded response without the network.
        self._client = anthropic.AsyncAnthropic(
            api_key=settings.anthropic_api_key,
            timeout=settings.ai_timeout_seconds,
            http_client=http_client,
        )
        self._model = settings.ai_model
        self._max_tokens = settings.ai_max_tokens
        self._effort = settings.ai_effort

    @property
    def model(self) -> str:
        return self._model

    async def stream_round(
        self,
        *,
        system: list[dict[str, Any]],
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]],
    ) -> AsyncGenerator[RoundEvent, None]:
        try:
            # Thinking stays at the model default (adaptive); depth comes from effort.
            async with self._client.messages.stream(
                model=self._model,
                max_tokens=self._max_tokens,
                system=system,  # type: ignore[arg-type]
                messages=messages,  # type: ignore[arg-type]
                tools=tools,  # type: ignore[arg-type]
                output_config={"effort": self._effort},
            ) as stream:
                text_block = -1
                async for event in stream:
                    if event.type == "content_block_start":
                        text_block = event.index if event.content_block.type == "text" else -1
                    elif event.type == "text" and text_block >= 0 and event.text:
                        yield TextDelta(text_block, event.text)
                final = await stream.get_final_message()
        except anthropic.APIError as exc:
            raise UpstreamError(type(exc).__name__) from exc
        usage = final.usage
        yield RoundEnd(
            content=list(final.content),
            stop_reason=final.stop_reason,
            usage={
                "input_tokens": usage.input_tokens,
                "output_tokens": usage.output_tokens,
                "cache_read_input_tokens": usage.cache_read_input_tokens or 0,
                "cache_creation_input_tokens": usage.cache_creation_input_tokens or 0,
            },
        )

    async def close(self) -> None:
        await self._client.close()
