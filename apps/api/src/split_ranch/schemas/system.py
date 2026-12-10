"""Public client config (`GET /config`)."""

from split_ranch.schemas.common import ReadModel


class FeaturesRead(ReadModel):
    # Google Sheets (docs/06): on when the server has Google credentials.
    sheets: bool
    push: bool
    # The AI assistant (docs/07): on when the server has ANTHROPIC_API_KEY.
    assistant: bool
    # Voice input for the assistant (not built yet).
    voice: bool


class ConfigRead(ReadModel):
    min_app_version: str
    features: FeaturesRead
