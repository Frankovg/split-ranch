"""The `/assistant/messages` body (what `useChat` sends) and its conversion to model turns.

Unlike the strict REST schemas, unknown fields are ignored: the AI SDK may add some
between versions. Only text parts are kept; data and tool parts sent back by the app are
dropped and never trusted.
"""

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field

from split_ranch.core.errors import Unprocessable

# Messages kept from the end of the conversation.
MAX_MESSAGES = 20
MAX_USER_CHARS = 2000
# The app sends back our own answers; anything longer is cut, not refused.
MAX_ASSISTANT_CHARS = 8000


class _Lenient(BaseModel):
    model_config = ConfigDict(extra="ignore")


class UIMessagePart(_Lenient):
    type: str = Field(max_length=64)
    text: str | None = Field(default=None, max_length=20_000)


class UIMessageIn(_Lenient):
    id: str | None = Field(default=None, max_length=128)
    role: Literal["system", "user", "assistant"]
    parts: list[UIMessagePart] = Field(default_factory=list, max_length=100)


class AssistantMessagesIn(_Lenient):
    id: str | None = Field(default=None, max_length=128)
    messages: list[UIMessageIn] = Field(min_length=1, max_length=200)
    trigger: str | None = Field(default=None, max_length=64)
    message_id: str | None = Field(default=None, alias="messageId", max_length=128)
    source: Literal["ai_text", "ai_voice"] = "ai_text"
    locale: Literal["es", "en"] = "es"


def _text(message: UIMessageIn) -> str:
    return "".join(p.text or "" for p in message.parts if p.type == "text").strip()


def to_model_messages(messages: list[UIMessageIn]) -> list[dict[str, Any]]:
    """Text-only turns for the model: the last `MAX_MESSAGES`, alternating roles,
    starting and ending with the user.

    Raises `422 invalid_request` when the user's text is too long or nothing is left to
    answer.
    """
    turns: list[dict[str, Any]] = []
    for message in messages[-MAX_MESSAGES:]:
        if message.role == "system":
            # Only the server writes instructions.
            continue
        text = _text(message)
        if not text:
            continue
        if message.role == "user" and len(text) > MAX_USER_CHARS:
            raise Unprocessable("Message too long", code="invalid_request")
        if message.role == "assistant":
            text = text[:MAX_ASSISTANT_CHARS]
        if turns and turns[-1]["role"] == message.role:
            turns[-1]["content"] += "\n\n" + text
        else:
            turns.append({"role": message.role, "content": text})
    while turns and turns[0]["role"] != "user":
        turns.pop(0)
    if not turns or turns[-1]["role"] != "user":
        raise Unprocessable("Nothing to answer", code="invalid_request")
    return [{"role": t["role"], "content": [{"type": "text", "text": t["content"]}]} for t in turns]
