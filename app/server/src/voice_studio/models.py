from __future__ import annotations

from typing import Annotated, List, Literal, Optional

from pydantic import BaseModel, Field, field_validator


TaskStatus = Literal["queued", "running", "completed", "failed", "cancelled"]
SegmentStatus = Literal["queued", "running", "completed", "failed", "cancelled"]
MergeStatus = Literal["pending", "merging", "ready", "failed"]


class Voice(BaseModel):
    short_name: str
    friendly_name: str
    locale: str
    gender: str
    status: str


class SynthesisRequest(BaseModel):
    text: str = Field(min_length=1, max_length=20_000)
    voice: str = Field(min_length=1, max_length=160)
    rate: int = Field(default=0, ge=-50, le=50)
    pitch: int = Field(default=0, ge=-50, le=50)
    volume: int = Field(default=0, ge=-50, le=50)

    @field_validator("text")
    @classmethod
    def text_must_contain_visible_characters(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("朗读文本不能为空")
        return value


class TaskCreate(SynthesisRequest):
    title: str = Field(min_length=1, max_length=200)

    @field_validator("title")
    @classmethod
    def title_must_contain_visible_characters(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("文档标题不能为空")
        return value.strip()


class TaskSegment(BaseModel):
    position: int
    text: str
    status: SegmentStatus
    attempts: int
    error: Optional[str] = None
    audio_ready: bool


class TaskSummary(BaseModel):
    id: str
    title: str
    status: TaskStatus
    progress: int
    total_segments: int
    completed_segments: int
    error: Optional[str] = None
    merge_status: MergeStatus
    merge_error: Optional[str] = None
    archived_at: Optional[str] = None
    created_at: str
    updated_at: str


class TaskDetail(TaskSummary):
    text: str
    voice: str
    rate: int
    pitch: int
    volume: int
    segments: List[TaskSegment]


class BatchOutputRequest(BaseModel):
    task_ids: List[Annotated[str, Field(min_length=1, max_length=64)]] = Field(
        min_length=1, max_length=50
    )

    @field_validator("task_ids")
    @classmethod
    def task_ids_must_be_unique(cls, value: List[str]) -> List[str]:
        if len(value) != len(set(value)):
            raise ValueError("不能重复选择同一个合成任务")
        return value


class MergeOutputsRequest(BatchOutputRequest):
    task_ids: List[Annotated[str, Field(min_length=1, max_length=64)]] = Field(
        min_length=2, max_length=50
    )
    title: str = Field(min_length=1, max_length=200)

    @field_validator("title")
    @classmethod
    def title_must_contain_visible_characters(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("合并音频标题不能为空")
        return value.strip()
