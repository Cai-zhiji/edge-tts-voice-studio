from __future__ import annotations

import asyncio
import shutil
from pathlib import Path
from typing import List, Optional, Protocol


class AudioMergeError(RuntimeError):
    """A user-recoverable error while building the full document audio."""


class AudioMerger(Protocol):
    async def merge(self, input_paths: List[Path], output_path: Path) -> None: ...


class FfmpegAudioMerger:
    def __init__(self, executable: Optional[str] = None) -> None:
        self.executable = executable or shutil.which("ffmpeg")

    async def merge(self, input_paths: List[Path], output_path: Path) -> None:
        if not input_paths:
            raise AudioMergeError("没有可合并的朗读段音频。")
        executable = self.executable or shutil.which("ffmpeg")
        if executable is None:
            raise AudioMergeError("未找到 FFmpeg，请安装后重新合并完整音频。")

        output_path.parent.mkdir(parents=True, exist_ok=True)
        temporary_path = output_path.with_name("complete.tmp.mp3")
        manifest_path = output_path.with_name("segments.ffconcat")
        self._validate_paths(input_paths, output_path.parent)
        manifest_path.write_text(
            "ffconcat version 1.0\n"
            + "".join(f"file '{path.name}'\n" for path in input_paths),
            encoding="utf-8",
        )

        try:
            process = await asyncio.create_subprocess_exec(
                executable,
                "-hide_banner",
                "-loglevel",
                "error",
                "-y",
                "-f",
                "concat",
                "-safe",
                "0",
                "-i",
                manifest_path.name,
                "-c",
                "copy",
                temporary_path.name,
                cwd=str(output_path.parent),
                stdout=asyncio.subprocess.DEVNULL,
                stderr=asyncio.subprocess.PIPE,
            )
            await process.communicate()
            if process.returncode != 0:
                raise AudioMergeError("完整音频合并失败，请检查 FFmpeg 后重试。")
            temporary_path.replace(output_path)
        finally:
            manifest_path.unlink(missing_ok=True)
            temporary_path.unlink(missing_ok=True)

    @staticmethod
    def _validate_paths(input_paths: List[Path], output_directory: Path) -> None:
        for path in input_paths:
            if path.parent != output_directory or not path.is_file():
                raise AudioMergeError("朗读段音频文件不完整，请重新生成后再合并。")
