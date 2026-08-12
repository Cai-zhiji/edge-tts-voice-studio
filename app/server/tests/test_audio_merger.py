from pathlib import Path

import pytest

from voice_studio.audio_merger import FfmpegAudioMerger


@pytest.mark.asyncio
async def test_ffmpeg_is_rediscovered_when_installed_after_service_start(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    discoveries = iter([None, "/newly-installed/ffmpeg"])
    monkeypatch.setattr("voice_studio.audio_merger.shutil.which", lambda _name: next(discoveries))
    merger = FfmpegAudioMerger()
    first = tmp_path / "0001.mp3"
    first.write_bytes(b"segment")

    class SuccessfulProcess:
        returncode = 0

        async def communicate(self) -> tuple[bytes, bytes]:
            (tmp_path / "complete.tmp.mp3").write_bytes(b"complete")
            return b"", b""

    async def create_process(executable: str, *_args: str, **_kwargs: object) -> SuccessfulProcess:
        assert executable == "/newly-installed/ffmpeg"
        return SuccessfulProcess()

    monkeypatch.setattr(
        "voice_studio.audio_merger.asyncio.create_subprocess_exec", create_process
    )

    await merger.merge([first], tmp_path / "complete.mp3")

    assert (tmp_path / "complete.mp3").read_bytes() == b"complete"
