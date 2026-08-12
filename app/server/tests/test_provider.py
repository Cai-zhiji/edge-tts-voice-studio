from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest

from voice_studio.models import SynthesisRequest
from voice_studio.provider import EdgeTtsProvider, ProviderError


VOICE_RECORD = {
    "ShortName": "zh-CN-XiaoxiaoNeural",
    "FriendlyName": "Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)",
    "Locale": "zh-CN",
    "Gender": "Female",
    "Status": "GA",
}


@pytest.mark.asyncio
async def test_voice_cache_is_used_when_online_refresh_fails(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    cache_path = tmp_path / "voices.json"

    async def online_voices() -> list[dict[str, Any]]:
        return [VOICE_RECORD]

    monkeypatch.setattr("voice_studio.provider.edge_tts.list_voices", online_voices)
    provider = EdgeTtsProvider(cache_path=cache_path)
    first_result = await provider.list_voices()

    async def offline_voices() -> list[dict[str, Any]]:
        raise OSError("offline")

    monkeypatch.setattr("voice_studio.provider.edge_tts.list_voices", offline_voices)
    second_result = await EdgeTtsProvider(cache_path=cache_path).list_voices()

    assert first_result == second_result
    assert first_result[0].short_name == "zh-CN-XiaoxiaoNeural"
    assert cache_path.exists()


@pytest.mark.asyncio
async def test_synthesis_converts_numeric_settings_to_edge_tts_format(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    captured: dict[str, Any] = {}

    class FakeCommunicate:
        def __init__(self, text: str, voice: str, **settings: str) -> None:
            captured.update(text=text, voice=voice, **settings)

        async def stream(self):
            yield {"type": "audio", "data": b"first"}
            yield {"type": "SentenceBoundary", "text": "ignored"}
            yield {"type": "audio", "data": b"second"}

    monkeypatch.setattr("voice_studio.provider.edge_tts.Communicate", FakeCommunicate)

    audio = await EdgeTtsProvider().synthesize(
        SynthesisRequest(
            text="测试朗读",
            voice="zh-CN-XiaoxiaoNeural",
            rate=-8,
            pitch=3,
            volume=5,
        )
    )

    assert audio == b"firstsecond"
    assert captured == {
        "text": "测试朗读",
        "voice": "zh-CN-XiaoxiaoNeural",
        "rate": "-8%",
        "pitch": "+3Hz",
        "volume": "+5%",
    }


@pytest.mark.asyncio
async def test_synthesis_rejects_empty_audio_response(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    class SilentCommunicate:
        def __init__(self, *_args: Any, **_kwargs: Any) -> None:
            pass

        async def stream(self):
            if False:
                yield None

    monkeypatch.setattr("voice_studio.provider.edge_tts.Communicate", SilentCommunicate)

    with pytest.raises(ProviderError, match="没有返回音频"):
        await EdgeTtsProvider().synthesize(
            SynthesisRequest(text="测试", voice="zh-CN-XiaoxiaoNeural")
        )


@pytest.mark.asyncio
async def test_synthesis_wraps_provider_construction_errors(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def invalid_communicate(*_args: Any, **_kwargs: Any) -> None:
        raise ValueError("invalid voice")

    monkeypatch.setattr(
        "voice_studio.provider.edge_tts.Communicate", invalid_communicate
    )

    with pytest.raises(ProviderError, match="在线朗读失败"):
        await EdgeTtsProvider().synthesize(
            SynthesisRequest(text="测试", voice="invalid-voice")
        )
