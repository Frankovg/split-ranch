"""GoogleSheetsClient over httpx.MockTransport: token checks, retries, service account."""

import json
from collections.abc import Callable

import httpx
import jwt
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

from split_ranch.integrations.google_sheets import (
    DRIVE_FILE_SCOPE,
    GoogleApiError,
    GoogleSheetsClient,
    InvalidGoogleToken,
    parse_layout,
)

CLIENT_ID = "web-client.apps.googleusercontent.com"
SA_EMAIL = "splitranch@project.iam.gserviceaccount.com"


@pytest.fixture(scope="module")
def private_key() -> rsa.RSAPrivateKey:
    return rsa.generate_private_key(public_exponent=65537, key_size=2048)


def make_client(
    private_key: rsa.RSAPrivateKey, handler: Callable[[httpx.Request], httpx.Response]
) -> tuple[GoogleSheetsClient, list[float]]:
    pem = private_key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    ).decode()
    sleeps: list[float] = []
    client = GoogleSheetsClient(
        service_account_json=json.dumps({"client_email": SA_EMAIL, "private_key": pem}),
        client_ids=frozenset({CLIENT_ID}),
        transport=httpx.MockTransport(handler),
        sleep=sleeps.append,
    )
    return client, sleeps


def tokeninfo(**overrides: object) -> dict[str, object]:
    return {
        "aud": CLIENT_ID,
        "azp": CLIENT_ID,
        "scope": f"openid {DRIVE_FILE_SCOPE}",
        "email": "juli@example.com",
        **overrides,
    }


@pytest.mark.parametrize(
    ("body", "message"),
    [
        (tokeninfo(aud="other", azp="other"), "another app"),
        (tokeninfo(scope="openid email"), "drive.file"),
        (tokeninfo(email=None), "no email"),
    ],
)
def test_verify_user_token_rejects(
    private_key: rsa.RSAPrivateKey, body: dict[str, object], message: str
) -> None:
    client, _ = make_client(private_key, lambda _r: httpx.Response(200, json=body))
    with pytest.raises(InvalidGoogleToken, match=message):
        client.verify_user_token("tok")


def test_verify_user_token_accepts_and_posts_the_token(private_key: rsa.RSAPrivateKey) -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json=tokeninfo())

    client, _ = make_client(private_key, handler)
    assert client.verify_user_token("tok").email == "juli@example.com"
    # The token travels in the body, never in the URL (access logs).
    assert seen[0].url.query == b""
    assert seen[0].content == b"access_token=tok"


def test_expired_user_token_is_invalid(private_key: rsa.RSAPrivateKey) -> None:
    client, _ = make_client(
        private_key, lambda _r: httpx.Response(400, json={"error": "invalid_token"})
    )
    with pytest.raises(InvalidGoogleToken):
        client.verify_user_token("tok")


def test_service_account_token_is_signed_and_cached(private_key: rsa.RSAPrivateKey) -> None:
    token_requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "oauth2.googleapis.com":
            token_requests.append(request)
            return httpx.Response(200, json={"access_token": "sa-token", "expires_in": 3600})
        assert request.headers["Authorization"] == "Bearer sa-token"
        return httpx.Response(200, json={"permissions": [{"id": "1", "role": "owner"}]})

    client, _ = make_client(private_key, handler)
    client.list_permissions("file")
    client.list_permissions("file")
    assert len(token_requests) == 1
    form = dict(x.split("=", 1) for x in token_requests[0].content.decode().split("&"))
    claims = jwt.decode(
        form["assertion"],
        private_key.public_key(),
        algorithms=["RS256"],
        audience="https://oauth2.googleapis.com/token",
    )
    assert claims["iss"] == SA_EMAIL
    assert "https://www.googleapis.com/auth/spreadsheets" in claims["scope"]


def test_retries_429_honouring_retry_after(private_key: rsa.RSAPrivateKey) -> None:
    answers = iter(
        [
            httpx.Response(200, json={"access_token": "sa", "expires_in": 3600}),
            httpx.Response(429, headers={"Retry-After": "3"}),
            httpx.Response(503),
            httpx.Response(200, json={"permissions": []}),
        ]
    )
    client, sleeps = make_client(private_key, lambda _r: next(answers))
    assert client.list_permissions("file") == []
    assert len(sleeps) == 2 and 3 <= sleeps[0] < 3.3


def test_batch_update_is_not_retried_on_server_errors(private_key: rsa.RSAPrivateKey) -> None:
    calls: list[str] = []

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "oauth2.googleapis.com":
            return httpx.Response(200, json={"access_token": "sa", "expires_in": 3600})
        calls.append(request.url.path)
        return httpx.Response(500, json={"error": {"message": "boom"}})

    client, _ = make_client(private_key, handler)
    with pytest.raises(GoogleApiError) as info:
        client.batch_update("file", [{"addSheet": {}}])
    assert info.value.status == 500 and info.value.message == "boom"
    assert len(calls) == 1


def test_lost_access_statuses() -> None:
    assert GoogleApiError(403, "x").access_lost
    assert GoogleApiError(404, "x").access_lost
    assert not GoogleApiError(500, "x").access_lost
    assert not GoogleApiError(None, "x").access_lost


def test_parse_layout() -> None:
    layout = parse_layout(
        {
            "sheets": [
                {
                    "properties": {
                        "sheetId": 7,
                        "title": "Ranchos",
                        "gridProperties": {"rowCount": 3, "columnCount": 12},
                    },
                    "protectedRanges": [{"protectedRangeId": 5, "description": "splitranch"}],
                }
            ]
        },
        {
            "matchedDeveloperMetadata": [
                {
                    "developerMetadata": {
                        "metadataKey": "splitranch.table",
                        "metadataValue": "1",
                        "location": {"locationType": "SHEET", "sheetId": 7},
                    }
                },
                {
                    "developerMetadata": {
                        "metadataKey": "splitranch.month",
                        "metadataValue": "2027-01",
                        "location": {
                            "locationType": "ROW",
                            "dimensionRange": {
                                "sheetId": 7,
                                "dimension": "ROWS",
                                "startIndex": 2,
                                "endIndex": 3,
                            },
                        },
                    }
                },
            ]
        },
    )
    assert layout.sheets[0].column_count == 12
    assert layout.protected_ranges[0].protected_range_id == 5
    table, month = layout.metadata
    assert (table.key, table.sheet_id, table.dimension) == ("splitranch.table", 7, None)
    assert (month.value, month.dimension, month.index) == ("2027-01", "ROWS", 2)
