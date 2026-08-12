from __future__ import annotations

from contextlib import asynccontextmanager
from importlib.metadata import version
from pathlib import Path
from typing import AsyncIterator
from typing import Optional

from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from starlette.background import BackgroundTask

from .audio_merger import AudioMergeError, AudioMerger, FfmpegAudioMerger
from .models import (
    BatchOutputRequest,
    MergeOutputsRequest,
    SynthesisRequest,
    TaskCreate,
    TaskDetail,
    TaskSummary,
    Voice,
)
from .output_manager import OutputManager, OutputSourceNotFoundError, safe_filename
from .provider import EdgeTtsProvider, ProviderError, TtsProvider
from .tasks import InvalidTaskStateError, TaskManager, TaskNotFoundError, TaskRepository


EDGE_TTS_VERSION = version("edge-tts")


def create_app(
    provider: Optional[TtsProvider] = None,
    database_path: Path = Path("app/server/data/voice-studio.db"),
    output_root: Path = Path("app/server/data/audio"),
    segment_timeout_seconds: float = 90,
    audio_merger: Optional[AudioMerger] = None,
) -> FastAPI:
    active_provider = provider or EdgeTtsProvider()
    repository = TaskRepository(database_path)
    active_audio_merger = audio_merger or FfmpegAudioMerger()
    output_manager = OutputManager(output_root.parent / "tmp", active_audio_merger)
    task_manager = TaskManager(
        repository,
        active_provider,
        active_audio_merger,
        output_root,
        segment_timeout_seconds,
    )

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        output_manager.initialize()
        await task_manager.start()
        yield
        await task_manager.stop()

    app = FastAPI(title="声笺本地服务", version="0.5.0", lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["http://127.0.0.1:5173", "http://localhost:5173"],
        allow_methods=["GET", "POST", "DELETE"],
        allow_headers=["Content-Type"],
    )

    @app.exception_handler(TaskNotFoundError)
    async def task_not_found(
        _request: Request, _error: TaskNotFoundError
    ) -> JSONResponse:
        return JSONResponse(status_code=404, content={"detail": "未找到这个合成任务。"})

    @app.exception_handler(InvalidTaskStateError)
    async def invalid_task_state(
        _request: Request, error: InvalidTaskStateError
    ) -> JSONResponse:
        return JSONResponse(status_code=409, content={"detail": str(error)})

    @app.exception_handler(OutputSourceNotFoundError)
    async def output_source_not_found(
        _request: Request, error: OutputSourceNotFoundError
    ) -> JSONResponse:
        return JSONResponse(status_code=404, content={"detail": str(error)})

    @app.exception_handler(AudioMergeError)
    async def audio_merge_failed(
        _request: Request, error: AudioMergeError
    ) -> JSONResponse:
        return JSONResponse(status_code=502, content={"detail": str(error)})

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
    async def tasks(archived: bool = False) -> list[TaskSummary]:
        return repository.list_tasks(archived)

    @app.post("/api/tasks/archive-completed")
    async def archive_completed_tasks() -> dict[str, int]:
        return {"archived_count": repository.archive_completed()}

    @app.post("/api/outputs/batch-download")
    async def batch_download(request: BatchOutputRequest) -> FileResponse:
        artifact = output_manager.create_batch_archive(
            repository.complete_audio_sources(request.task_ids)
        )
        return FileResponse(
            artifact.path,
            media_type=artifact.media_type,
            filename=artifact.filename,
            background=BackgroundTask(artifact.cleanup),
        )

    @app.post("/api/outputs/merge")
    async def merge_outputs(request: MergeOutputsRequest) -> FileResponse:
        artifact = await output_manager.merge_complete_audio(
            repository.complete_audio_sources(request.task_ids), request.title
        )
        return FileResponse(
            artifact.path,
            media_type=artifact.media_type,
            filename=artifact.filename,
            background=BackgroundTask(artifact.cleanup),
        )

    @app.get("/api/tasks/{task_id}", response_model=TaskDetail)
    async def task(task_id: str) -> TaskDetail:
        return repository.get(task_id)

    @app.post("/api/tasks/{task_id}/cancel", response_model=TaskDetail)
    async def cancel_task(task_id: str) -> TaskDetail:
        return repository.cancel(task_id)

    @app.post("/api/tasks/{task_id}/retry", response_model=TaskDetail, status_code=202)
    async def retry_task(task_id: str) -> TaskDetail:
        return await task_manager.retry(task_id)

    @app.post(
        "/api/tasks/{task_id}/regenerate", response_model=TaskDetail, status_code=202
    )
    async def regenerate_task(task_id: str) -> TaskDetail:
        return await task_manager.regenerate(task_id)

    @app.post("/api/tasks/{task_id}/merge", response_model=TaskDetail, status_code=202)
    async def merge_task(task_id: str) -> TaskDetail:
        return await task_manager.merge(task_id)

    @app.delete("/api/tasks/{task_id}", status_code=204)
    async def delete_task(task_id: str) -> Response:
        task_manager.delete(task_id)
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

    @app.get("/api/tasks/{task_id}/audio")
    async def full_task_audio(task_id: str) -> FileResponse:
        task = repository.get(task_id)
        try:
            audio_path = repository.full_audio_path(task_id)
        except TaskNotFoundError as error:
            raise HTTPException(status_code=404, detail="完整音频尚未生成。") from error
        if not audio_path.exists():
            raise HTTPException(status_code=404, detail="完整音频文件不存在。")
        return FileResponse(
            audio_path,
            media_type="audio/mpeg",
            filename=f"{_safe_filename(task.title)}.mp3",
        )

    return app


async def _synthesize(provider: TtsProvider, request: SynthesisRequest) -> bytes:
    try:
        return await provider.synthesize(request)
    except ProviderError as error:
        raise HTTPException(status_code=502, detail=str(error)) from error


def _safe_filename(title: str) -> str:
    return safe_filename(title, "声笺-完整音频")
