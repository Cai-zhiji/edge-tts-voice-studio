from __future__ import annotations

from contextlib import asynccontextmanager
from importlib.metadata import version
from pathlib import Path
from typing import AsyncIterator
from typing import Optional

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response

from .models import SynthesisRequest, TaskCreate, TaskDetail, TaskSummary, Voice
from .provider import EdgeTtsProvider, ProviderError, TtsProvider
from .tasks import InvalidTaskStateError, TaskManager, TaskNotFoundError, TaskRepository


EDGE_TTS_VERSION = version("edge-tts")


def create_app(
    provider: Optional[TtsProvider] = None,
    database_path: Path = Path("app/server/data/voice-studio.db"),
    output_root: Path = Path("app/server/data/audio"),
    segment_timeout_seconds: float = 90,
) -> FastAPI:
    active_provider = provider or EdgeTtsProvider()
    repository = TaskRepository(database_path)
    task_manager = TaskManager(
        repository, active_provider, output_root, segment_timeout_seconds
    )

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        await task_manager.start()
        yield
        await task_manager.stop()

    app = FastAPI(title="声笺本地服务", version="0.3.0", lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["http://127.0.0.1:5173", "http://localhost:5173"],
        allow_methods=["GET", "POST", "DELETE"],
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

    @app.post("/api/tasks", response_model=TaskDetail, status_code=202)
    async def create_task(request: TaskCreate) -> TaskDetail:
        return await task_manager.create(request)

    @app.get("/api/tasks", response_model=list[TaskSummary])
    async def tasks() -> list[TaskSummary]:
        return repository.list_tasks()

    @app.get("/api/tasks/{task_id}", response_model=TaskDetail)
    async def task(task_id: str) -> TaskDetail:
        try:
            return repository.get(task_id)
        except TaskNotFoundError as error:
            raise HTTPException(status_code=404, detail="未找到这个合成任务。") from error

    @app.post("/api/tasks/{task_id}/cancel", response_model=TaskDetail)
    async def cancel_task(task_id: str) -> TaskDetail:
        try:
            return repository.cancel(task_id)
        except TaskNotFoundError as error:
            raise HTTPException(status_code=404, detail="未找到这个合成任务。") from error
        except InvalidTaskStateError as error:
            raise HTTPException(status_code=409, detail=str(error)) from error

    @app.post("/api/tasks/{task_id}/retry", response_model=TaskDetail, status_code=202)
    async def retry_task(task_id: str) -> TaskDetail:
        try:
            return await task_manager.retry(task_id)
        except TaskNotFoundError as error:
            raise HTTPException(status_code=404, detail="未找到这个合成任务。") from error
        except InvalidTaskStateError as error:
            raise HTTPException(status_code=409, detail=str(error)) from error

    @app.post(
        "/api/tasks/{task_id}/regenerate", response_model=TaskDetail, status_code=202
    )
    async def regenerate_task(task_id: str) -> TaskDetail:
        try:
            return await task_manager.regenerate(task_id)
        except TaskNotFoundError as error:
            raise HTTPException(status_code=404, detail="未找到这个合成任务。") from error

    @app.delete("/api/tasks/{task_id}", status_code=204)
    async def delete_task(task_id: str) -> Response:
        try:
            task_manager.delete(task_id)
        except TaskNotFoundError as error:
            raise HTTPException(status_code=404, detail="未找到这个合成任务。") from error
        except InvalidTaskStateError as error:
            raise HTTPException(status_code=409, detail=str(error)) from error
        return Response(status_code=204)

    @app.get("/api/tasks/{task_id}/segments/{position}/audio")
    async def segment_audio(task_id: str, position: int) -> FileResponse:
        try:
            audio_path = repository.audio_path(task_id, position)
        except TaskNotFoundError as error:
            raise HTTPException(status_code=404, detail="朗读段音频尚未生成。") from error
        if not audio_path.exists():
            raise HTTPException(status_code=404, detail="朗读段音频文件不存在。")
        return FileResponse(
            audio_path,
            media_type="audio/mpeg",
            filename=f"{task_id}-{position:04d}.mp3",
        )

    return app


async def _synthesize(provider: TtsProvider, request: SynthesisRequest) -> bytes:
    try:
        return await provider.synthesize(request)
    except ProviderError as error:
        raise HTTPException(status_code=502, detail=str(error)) from error
