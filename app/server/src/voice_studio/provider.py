from __future__ import annotations

import json
from pathlib import Path
from typing import Protocol

import edge_tts

from .models import SynthesisRequest, Voice


class ProviderError(RuntimeError):
    """A user-recoverable error returned by a TTS provider."""


class TtsProvider(Protocol):
    async def list_voices(self) -> list[Voice]: ...

    async def synthesize(self, request: SynthesisRequest) -> bytes: ...


class EdgeTtsProvider:
    def __init__(self, cache_path: Path = Path("app/server/data/voices.json")) -> None:
        self.cache_path = cache_path

    async def list_voices(self) -> list[Voice]:
        try:
            records = await edge_tts.list_voices()
        except Exception as error:
            cached = self._read_cached_voices()
            if cached:
                return cached
            raise ProviderError("无法获取在线音色，请检查网络后重试。") from error

        voices = [
            Voice(
                short_name=record["ShortName"],
                friendly_name=record.get("FriendlyName") or record["ShortName"],
                locale=record.get("Locale", ""),
                gender=record.get("Gender", "Unknown"),
                status=record.get("Status", "Unknown"),
            )
            for record in records
        ]
        self._write_cached_voices(voices)
        return voices

    async def synthesize(self, request: SynthesisRequest) -> bytes:
        audio = bytearray()
        try:
            communicate = edge_tts.Communicate(
                request.text,
                request.voice,
                rate=_signed(request.rate, "%"),
                pitch=_signed(request.pitch, "Hz"),
                volume=_signed(request.volume, "%"),
            )
            async for chunk in communicate.stream():
                if chunk["type"] == "audio":
                    audio.extend(chunk["data"])
        except Exception as error:
            raise ProviderError("在线朗读失败，请检查网络或稍后重试。") from error

        if not audio:
            raise ProviderError("在线服务没有返回音频，请稍后重试。")
        return bytes(audio)

    def _read_cached_voices(self) -> list[Voice]:
        try:
            records = json.loads(self.cache_path.read_text(encoding="utf-8"))
            return [Voice.model_validate(record) for record in records]
        except (OSError, ValueError, TypeError):
            return []

    def _write_cached_voices(self, voices: list[Voice]) -> None:
        try:
            self.cache_path.parent.mkdir(parents=True, exist_ok=True)
            temporary_path = self.cache_path.with_suffix(".tmp")
            temporary_path.write_text(
                json.dumps(
                    [voice.model_dump() for voice in voices],
                    ensure_ascii=False,
                    indent=2,
                ),
                encoding="utf-8",
            )
            temporary_path.replace(self.cache_path)
        except OSError:
            # A failed cache write must not block a successful online response.
            return


def _signed(value: int, unit: str) -> str:
    return f"{value:+d}{unit}"
