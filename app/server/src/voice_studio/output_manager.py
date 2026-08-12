from __future__ import annotations

import os
import shutil
import tempfile
import zipfile
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import List

from .audio_merger import AudioMerger
from .tasks import CompleteAudioSource


class OutputSourceNotFoundError(FileNotFoundError):
    pass


@dataclass(frozen=True)
class TemporaryArtifact:
    path: Path
    filename: str
    media_type: str
    directory: Path

    def cleanup(self) -> None:
        shutil.rmtree(self.directory, ignore_errors=True)


class OutputManager:
    def __init__(self, temporary_root: Path, audio_merger: AudioMerger) -> None:
        self.temporary_root = temporary_root
        self.audio_merger = audio_merger

    def initialize(self) -> None:
        shutil.rmtree(self.temporary_root, ignore_errors=True)
        self.temporary_root.mkdir(parents=True, exist_ok=True)

    def create_batch_archive(
        self, sources: List[CompleteAudioSource]
    ) -> TemporaryArtifact:
        directory = self._temporary_directory()
        archive_path = directory / "complete-audio.zip"
        try:
            names = _unique_audio_names([source.title for source in sources])
            with zipfile.ZipFile(
                archive_path, "w", compression=zipfile.ZIP_STORED
            ) as archive:
                for source, name in zip(sources, names):
                    if not source.path.is_file():
                        raise OutputSourceNotFoundError("完整音频文件不存在。")
                    archive.write(source.path, arcname=name)
            return TemporaryArtifact(
                path=archive_path,
                filename=f"声笺-完整音频-{datetime.now().strftime('%Y%m%d-%H%M%S')}.zip",
                media_type="application/zip",
                directory=directory,
            )
        except Exception:
            shutil.rmtree(directory, ignore_errors=True)
            raise

    async def merge_complete_audio(
        self, sources: List[CompleteAudioSource], title: str
    ) -> TemporaryArtifact:
        directory = self._temporary_directory()
        output_path = directory / "merged.mp3"
        try:
            staged_paths: List[Path] = []
            for position, source in enumerate(sources, 1):
                if not source.path.is_file():
                    raise OutputSourceNotFoundError("完整音频文件不存在。")
                staged_path = directory / f"{position:04d}.mp3"
                try:
                    os.link(source.path, staged_path)
                except OSError:
                    shutil.copy2(source.path, staged_path)
                staged_paths.append(staged_path)
            await self.audio_merger.merge(staged_paths, output_path)
            return TemporaryArtifact(
                path=output_path,
                filename=f"{safe_filename(title, '声笺-合并音频')}.mp3",
                media_type="audio/mpeg",
                directory=directory,
            )
        except Exception:
            shutil.rmtree(directory, ignore_errors=True)
            raise

    def _temporary_directory(self) -> Path:
        return Path(tempfile.mkdtemp(prefix="output-", dir=self.temporary_root))


def safe_filename(value: str, fallback: str) -> str:
    forbidden = '/\\:*?"<>|'
    cleaned = "".join(
        character
        for character in value
        if character not in forbidden and ord(character) >= 32
    ).strip(" .")
    return cleaned or fallback


def _unique_audio_names(titles: List[str]) -> List[str]:
    used: dict[str, int] = {}
    names: List[str] = []
    for title in titles:
        base = safe_filename(title, "声笺-完整音频")
        used[base] = used.get(base, 0) + 1
        suffix = "" if used[base] == 1 else f" ({used[base]})"
        names.append(f"{base}{suffix}.mp3")
    return names
