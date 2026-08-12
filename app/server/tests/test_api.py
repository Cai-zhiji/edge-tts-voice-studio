from __future__ import annotations

from fastapi.testclient import TestClient

from voice_studio.api import create_app
from voice_studio.models import SynthesisRequest, Voice
from voice_studio.provider import ProviderError


class FakeProvider:
    def __init__(self) -> None:
        self.requests: list[SynthesisRequest] = []
        self.fail_with: str | None = None

    async def list_voices(self) -> list[Voice]:
        if self.fail_with:
            raise ProviderError(self.fail_with)
        return [
            Voice(
                short_name="zh-CN-XiaoxiaoNeural",
                friendly_name="晓晓",
                locale="zh-CN",
                gender="Female",
                status="GA",
            ),
            Voice(
                short_name="en-US-EmmaNeural",
                friendly_name="Emma",
                locale="en-US",
                gender="Female",
                status="GA",
            ),
        ]

    async def synthesize(self, request: SynthesisRequest) -> bytes:
        if self.fail_with:
            raise ProviderError(self.fail_with)
        self.requests.append(request)
        return b"ID3-fake-mp3"


def make_client() -> tuple[TestClient, FakeProvider]:
    provider = FakeProvider()
    return TestClient(create_app(provider)), provider


def test_health_reports_local_service_ready() -> None:
    client, _ = make_client()

    response = client.get("/api/health")

    assert response.status_code == 200
    assert response.json() == {
        "status": "ok",
        "service": "voice-studio",
        "provider": "edge-tts",
        "provider_version": "7.2.8",
    }


def test_voices_returns_only_requested_locale() -> None:
    client, _ = make_client()

    response = client.get("/api/voices?locale=zh-CN")

    assert response.status_code == 200
    assert response.json() == [
        {
            "short_name": "zh-CN-XiaoxiaoNeural",
            "friendly_name": "晓晓",
            "locale": "zh-CN",
            "gender": "Female",
            "status": "GA",
        }
    ]


def test_preview_limits_text_and_forwards_voice_settings() -> None:
    client, provider = make_client()
    text = "朗读内容" * 80

    response = client.post(
        "/api/preview",
        json={
            "text": text,
            "voice": "zh-CN-XiaoxiaoNeural",
            "rate": -8,
            "pitch": 2,
            "volume": 5,
        },
    )

    assert response.status_code == 200
    assert response.headers["content-type"] == "audio/mpeg"
    assert response.content == b"ID3-fake-mp3"
    assert provider.requests == [
        SynthesisRequest(
            text=text[:200],
            voice="zh-CN-XiaoxiaoNeural",
            rate=-8,
            pitch=2,
            volume=5,
        )
    ]


def test_synthesize_returns_downloadable_mp3() -> None:
    client, provider = make_client()

    response = client.post(
        "/api/synthesize",
        json={
            "text": "这是一段需要生成的文本。",
            "voice": "zh-CN-XiaoxiaoNeural",
            "rate": 0,
            "pitch": 0,
            "volume": 0,
        },
    )

    assert response.status_code == 200
    assert response.content == b"ID3-fake-mp3"
    assert response.headers["content-disposition"] == 'attachment; filename="voice-studio.mp3"'
    assert provider.requests[0].text == "这是一段需要生成的文本。"


def test_invalid_request_is_rejected_before_provider_call() -> None:
    client, provider = make_client()

    response = client.post(
        "/api/synthesize",
        json={
            "text": "",
            "voice": "zh-CN-XiaoxiaoNeural",
            "rate": 80,
            "pitch": 0,
            "volume": 0,
        },
    )

    assert response.status_code == 422
    assert provider.requests == []


def test_provider_failure_becomes_recoverable_gateway_error() -> None:
    client, provider = make_client()
    provider.fail_with = "在线朗读服务暂时不可用，请稍后重试。"

    response = client.get("/api/voices")

    assert response.status_code == 502
    assert response.json() == {
        "detail": "在线朗读服务暂时不可用，请稍后重试。"
    }
