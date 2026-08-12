from __future__ import annotations

from pydantic import BaseModel, Field, field_validator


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
