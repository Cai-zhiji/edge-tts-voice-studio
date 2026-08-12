from __future__ import annotations

import asyncio
import re
import shutil
import sqlite3
from contextlib import suppress
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterable, List
from uuid import uuid4

from pydantic import TypeAdapter

from .models import (
    SegmentStatus,
    SynthesisRequest,
    TaskCreate,
    TaskDetail,
    TaskSegment,
    TaskStatus,
    TaskSummary,
)
from .provider import ProviderError, TtsProvider


SENTENCE_PATTERN = re.compile(r"[^。！？!?；;\n]+[。！？!?；;]?[ \t]*|\n+")
MAX_SEGMENT_LENGTH = 800
TASK_STATUS_ADAPTER: TypeAdapter[TaskStatus] = TypeAdapter(TaskStatus)
SEGMENT_STATUS_ADAPTER: TypeAdapter[SegmentStatus] = TypeAdapter(SegmentStatus)


class TaskNotFoundError(LookupError):
    pass


class InvalidTaskStateError(RuntimeError):
    pass


class TaskRepository:
    def __init__(self, database_path: Path) -> None:
        self.database_path = database_path

    def initialize(self) -> None:
        self.database_path.parent.mkdir(parents=True, exist_ok=True)
        with self._connect() as connection:
            connection.executescript(
                """
                CREATE TABLE IF NOT EXISTS tasks (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    text TEXT NOT NULL,
                    voice TEXT NOT NULL,
                    rate INTEGER NOT NULL,
                    pitch INTEGER NOT NULL,
                    volume INTEGER NOT NULL,
                    status TEXT NOT NULL,
                    error TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );
                CREATE TABLE IF NOT EXISTS segments (
                    task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
                    position INTEGER NOT NULL,
                    text TEXT NOT NULL,
                    status TEXT NOT NULL,
                    attempts INTEGER NOT NULL DEFAULT 0,
                    error TEXT,
                    audio_path TEXT,
                    PRIMARY KEY (task_id, position)
                );
                CREATE INDEX IF NOT EXISTS tasks_updated_at_idx ON tasks(updated_at DESC);
                """
            )

    def create(self, request: TaskCreate) -> TaskDetail:
        task_id = uuid4().hex
        now = _now()
        segments = split_reading_segments(request.text)
        with self._connect() as connection:
            connection.execute(
                """
                INSERT INTO tasks (
                    id, title, text, voice, rate, pitch, volume,
                    status, error, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', NULL, ?, ?)
                """,
                (
                    task_id,
                    request.title,
                    request.text,
                    request.voice,
                    request.rate,
                    request.pitch,
                    request.volume,
                    now,
                    now,
                ),
            )
            connection.executemany(
                """
                INSERT INTO segments (task_id, position, text, status)
                VALUES (?, ?, ?, 'queued')
                """,
                [(task_id, position, text) for position, text in enumerate(segments, 1)],
            )
        return self.get(task_id)

    def list_tasks(self) -> List[TaskSummary]:
        with self._connect() as connection:
            rows = connection.execute(
                "SELECT * FROM tasks ORDER BY updated_at DESC, created_at DESC"
            ).fetchall()
            return [self._summary(connection, row) for row in rows]

    def get(self, task_id: str) -> TaskDetail:
        with self._connect() as connection:
            row = connection.execute(
                "SELECT * FROM tasks WHERE id = ?", (task_id,)
            ).fetchone()
            if row is None:
                raise TaskNotFoundError(task_id)
            segment_rows = connection.execute(
                "SELECT * FROM segments WHERE task_id = ? ORDER BY position",
                (task_id,),
            ).fetchall()
            summary = self._summary(connection, row)
            return TaskDetail(
                **summary.model_dump(),
                text=str(row["text"]),
                voice=str(row["voice"]),
                rate=int(row["rate"]),
                pitch=int(row["pitch"]),
                volume=int(row["volume"]),
                segments=[self._segment(segment) for segment in segment_rows],
            )

    def recover_unfinished(self) -> List[str]:
        now = _now()
        with self._connect() as connection:
            connection.execute(
                """
                UPDATE segments SET status = 'queued', error = NULL
                WHERE status = 'running'
                """
            )
            connection.execute(
                """
                UPDATE tasks SET status = 'queued', error = NULL, updated_at = ?
                WHERE status IN ('queued', 'running')
                """,
                (now,),
            )
            rows = connection.execute(
                "SELECT id FROM tasks WHERE status = 'queued' ORDER BY created_at"
            ).fetchall()
            return [str(row["id"]) for row in rows]

    def set_task_status(
        self, task_id: str, status: TaskStatus, error: str | None = None
    ) -> None:
        with self._connect() as connection:
            result = connection.execute(
                "UPDATE tasks SET status = ?, error = ?, updated_at = ? WHERE id = ?",
                (status, error, _now(), task_id),
            )
            if result.rowcount == 0:
                raise TaskNotFoundError(task_id)

    def set_segment_running(self, task_id: str, position: int) -> None:
        with self._connect() as connection:
            connection.execute(
                """
                UPDATE segments
                SET status = 'running', attempts = attempts + 1, error = NULL
                WHERE task_id = ? AND position = ?
                """,
                (task_id, position),
            )
            self._touch(connection, task_id)

    def set_segment_completed(self, task_id: str, position: int, audio_path: Path) -> None:
        with self._connect() as connection:
            connection.execute(
                """
                UPDATE segments
                SET status = 'completed', error = NULL, audio_path = ?
                WHERE task_id = ? AND position = ?
                """,
                (str(audio_path), task_id, position),
            )
            self._touch(connection, task_id)

    def set_segment_failed(self, task_id: str, position: int, error: str) -> None:
        with self._connect() as connection:
            connection.execute(
                """
                UPDATE segments SET status = 'failed', error = ?
                WHERE task_id = ? AND position = ?
                """,
                (error, task_id, position),
            )
            self._touch(connection, task_id)

    def cancel(self, task_id: str) -> TaskDetail:
        task = self.get(task_id)
        if task.status not in {"queued", "running"}:
            raise InvalidTaskStateError("只有等待中或生成中的任务可以取消。")
        with self._connect() as connection:
            connection.execute(
                """
                UPDATE segments SET status = 'cancelled'
                WHERE task_id = ? AND status IN ('queued', 'running')
                """,
                (task_id,),
            )
            connection.execute(
                """
                UPDATE tasks SET status = 'cancelled', error = NULL, updated_at = ?
                WHERE id = ?
                """,
                (_now(), task_id),
            )
        return self.get(task_id)

    def retry(self, task_id: str) -> TaskDetail:
        task = self.get(task_id)
        if task.status not in {"failed", "cancelled"}:
            raise InvalidTaskStateError("只有失败或已取消的任务可以重试。")
        with self._connect() as connection:
            connection.execute(
                """
                UPDATE segments SET status = 'queued', error = NULL
                WHERE task_id = ? AND status != 'completed'
                """,
                (task_id,),
            )
            connection.execute(
                """
                UPDATE tasks SET status = 'queued', error = NULL, updated_at = ?
                WHERE id = ?
                """,
                (_now(), task_id),
            )
        return self.get(task_id)

    def delete(self, task_id: str) -> None:
        task = self.get(task_id)
        if task.status in {"queued", "running"}:
            raise InvalidTaskStateError("请先取消活动任务，再执行删除。")
        with self._connect() as connection:
            connection.execute("DELETE FROM segments WHERE task_id = ?", (task_id,))
            connection.execute("DELETE FROM tasks WHERE id = ?", (task_id,))

    def audio_path(self, task_id: str, position: int) -> Path:
        with self._connect() as connection:
            row = connection.execute(
                """
                SELECT audio_path FROM segments
                WHERE task_id = ? AND position = ? AND status = 'completed'
                """,
                (task_id, position),
            ).fetchone()
            if row is None or not row["audio_path"]:
                raise TaskNotFoundError(f"{task_id}:{position}")
            return Path(str(row["audio_path"]))

    def _summary(self, connection: sqlite3.Connection, row: sqlite3.Row) -> TaskSummary:
        counts = connection.execute(
            """
            SELECT COUNT(*) AS total,
                   SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed
            FROM segments WHERE task_id = ?
            """,
            (row["id"],),
        ).fetchone()
        total = int(counts["total"] or 0)
        completed = int(counts["completed"] or 0)
        progress = round(completed / total * 100) if total else 0
        return TaskSummary(
            id=str(row["id"]),
            title=str(row["title"]),
            status=TASK_STATUS_ADAPTER.validate_python(row["status"]),
            progress=progress,
            total_segments=total,
            completed_segments=completed,
            error=str(row["error"]) if row["error"] is not None else None,
            created_at=str(row["created_at"]),
            updated_at=str(row["updated_at"]),
        )

    @staticmethod
    def _segment(row: sqlite3.Row) -> TaskSegment:
        return TaskSegment(
            position=int(row["position"]),
            text=str(row["text"]),
            status=SEGMENT_STATUS_ADAPTER.validate_python(row["status"]),
            attempts=int(row["attempts"]),
            error=str(row["error"]) if row["error"] is not None else None,
            audio_ready=bool(row["audio_path"]),
        )

    @staticmethod
    def _touch(connection: sqlite3.Connection, task_id: str) -> None:
        connection.execute(
            "UPDATE tasks SET updated_at = ? WHERE id = ?", (_now(), task_id)
        )

    def _connect(self) -> sqlite3.Connection:
        connection = sqlite3.connect(self.database_path, timeout=10)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA foreign_keys = ON")
        return connection


class TaskManager:
    def __init__(
        self,
        repository: TaskRepository,
        provider: TtsProvider,
        output_root: Path,
        segment_timeout_seconds: float = 90,
    ) -> None:
        self.repository = repository
        self.provider = provider
        self.output_root = output_root
        self.segment_timeout_seconds = segment_timeout_seconds
        self._queue: asyncio.Queue[str] | None = None
        self._worker: asyncio.Task[None] | None = None

    async def start(self) -> None:
        self.repository.initialize()
        self._queue = asyncio.Queue()
        for task_id in self.repository.recover_unfinished():
            await self._queue.put(task_id)
        self._worker = asyncio.create_task(self._run(), name="voice-studio-task-worker")

    async def stop(self) -> None:
        if self._worker is None:
            return
        self._worker.cancel()
        with suppress(asyncio.CancelledError):
            await self._worker
        self._worker = None

    async def create(self, request: TaskCreate) -> TaskDetail:
        task = self.repository.create(request)
        await self._active_queue().put(task.id)
        return task

    async def retry(self, task_id: str) -> TaskDetail:
        task = self.repository.retry(task_id)
        await self._active_queue().put(task.id)
        return task

    async def regenerate(self, task_id: str) -> TaskDetail:
        source = self.repository.get(task_id)
        return await self.create(
            TaskCreate(
                title=source.title,
                text=source.text,
                voice=source.voice,
                rate=source.rate,
                pitch=source.pitch,
                volume=source.volume,
            )
        )

    def delete(self, task_id: str) -> None:
        self.repository.delete(task_id)
        shutil.rmtree(self.output_root / task_id, ignore_errors=True)

    async def _run(self) -> None:
        queue = self._active_queue()
        while True:
            task_id = await queue.get()
            try:
                try:
                    await self._process(task_id)
                except Exception:
                    self._mark_unexpected_failure(task_id)
            finally:
                queue.task_done()

    def _mark_unexpected_failure(self, task_id: str) -> None:
        message = "本地任务处理失败，请检查存储空间后重试。"
        try:
            task = self.repository.get(task_id)
            running = next(
                (segment for segment in task.segments if segment.status == "running"),
                None,
            )
            if running is not None:
                self.repository.set_segment_failed(task_id, running.position, message)
            self.repository.set_task_status(task_id, "failed", message)
        except Exception:
            # The worker must remain alive even when the persistence layer is unavailable.
            return

    def _active_queue(self) -> asyncio.Queue[str]:
        if self._queue is None:
            raise RuntimeError("任务管理器尚未启动。")
        return self._queue

    async def _process(self, task_id: str) -> None:
        try:
            task = self.repository.get(task_id)
        except TaskNotFoundError:
            return
        if task.status != "queued":
            return
        self.repository.set_task_status(task_id, "running")

        for segment in task.segments:
            if segment.status == "completed":
                continue
            if self.repository.get(task_id).status == "cancelled":
                return
            self.repository.set_segment_running(task_id, segment.position)
            try:
                audio = await asyncio.wait_for(
                    self.provider.synthesize(
                        SynthesisRequest(
                            text=segment.text,
                            voice=task.voice,
                            rate=task.rate,
                            pitch=task.pitch,
                            volume=task.volume,
                        )
                    ),
                    timeout=self.segment_timeout_seconds,
                )
            except asyncio.TimeoutError:
                message = "在线朗读超时，请检查网络后重试。"
                self.repository.set_segment_failed(task_id, segment.position, message)
                self.repository.set_task_status(task_id, "failed", message)
                return
            except Exception as error:
                message = (
                    str(error)
                    if isinstance(error, ProviderError)
                    else "朗读段生成失败，请稍后重试。"
                )
                self.repository.set_segment_failed(task_id, segment.position, message)
                self.repository.set_task_status(task_id, "failed", message)
                return

            if self.repository.get(task_id).status == "cancelled":
                return
            task_directory = self.output_root / task_id
            task_directory.mkdir(parents=True, exist_ok=True)
            audio_path = task_directory / f"{segment.position:04d}.mp3"
            audio_path.write_bytes(audio)
            self.repository.set_segment_completed(task_id, segment.position, audio_path)

        self.repository.set_task_status(task_id, "completed")


def split_reading_segments(text: str) -> list[str]:
    natural_segments = [part.strip() for part in SENTENCE_PATTERN.findall(text) if part.strip()]
    return list(_limit_segment_lengths(natural_segments)) or [text.strip()]


def _limit_segment_lengths(segments: Iterable[str]) -> Iterable[str]:
    for segment in segments:
        for start in range(0, len(segment), MAX_SEGMENT_LENGTH):
            yield segment[start : start + MAX_SEGMENT_LENGTH]


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()
