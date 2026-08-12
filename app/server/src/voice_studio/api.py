from __future__ import annotations

from importlib.metadata import version
from typing import Optional

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response

from .models import SynthesisRequest, Voice
from .provider import EdgeTtsProvider, ProviderError, TtsProvider


EDGE_TTS_VERSION = version("edge-tts")


def create_app(provider: Optional[TtsProvider] = None) -> FastAPI:
    active_provider = provider or EdgeTtsProvider()
    app = FastAPI(title="声笺本地服务", version="0.1.0")
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["http://127.0.0.1:5173", "http://localhost:5173"],
        allow_methods=["GET", "POST"],
        allow_headers=["Content-Type"],
    )

    @app.get("/api/health")
    async def health() -> dict[str, str]:
        return {
            "status": "ok",
            "service": "voice-studio",
            "provider": "edge-tts",
            "provider_version": EDGE_TTS_VERSION,
        }

    @app.get("/api/voices", response_model=list[Voice])
    async def voices(locale: Optional[str] = Query(default="zh-CN", max_length=20)) -> list[Voice]:
        try:
            available = await active_provider.list_voices()
        except ProviderError as error:
            raise HTTPException(status_code=502, detail=str(error)) from error
        if not locale:
            return available
        return [voice for voice in available if voice.locale == locale]

    @app.post("/api/preview")
    async def preview(request: SynthesisRequest) -> Response:
        preview_request = request.model_copy(update={"text": request.text[:200]})
        audio = await _synthesize(active_provider, preview_request)
        return Response(content=audio, media_type="audio/mpeg")

    @app.post("/api/synthesize")
    async def synthesize(request: SynthesisRequest) -> Response:
        audio = await _synthesize(active_provider, request)
        return Response(
            content=audio,
            media_type="audio/mpeg",
            headers={"Content-Disposition": 'attachment; filename="voice-studio.mp3"'},
        )

    return app


async def _synthesize(provider: TtsProvider, request: SynthesisRequest) -> bytes:
    try:
        return await provider.synthesize(request)
    except ProviderError as error:
        raise HTTPException(status_code=502, detail=str(error)) from error
