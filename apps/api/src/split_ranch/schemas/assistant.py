"""Assistant schemas that are part of the REST contract (the chat stream is not)."""

from split_ranch.schemas.common import ReadModel


class TranscriptRead(ReadModel):
    text: str
