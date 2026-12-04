"""Public client config (`GET /config`)."""

from split_ranch.schemas.common import ReadModel


class FeaturesRead(ReadModel):
    # Google Sheets export is not built yet.
    sheets: bool
    push: bool
    # The AI assistant (docs/07): on when the server has ANTHROPIC_API_KEY.
    assistant: bool
    # Voice input for the assistant (not built yet).
    voice: bool


class ConfigRead(ReadModel):
    min_app_version: str
    features: FeaturesRead
