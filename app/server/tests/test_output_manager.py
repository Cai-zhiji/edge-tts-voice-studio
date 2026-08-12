from pathlib import Path
from typing import Any

import pytest

from voice_studio.output_manager import ArtifactFileResponse, TemporaryArtifact


@pytest.mark.asyncio
async def test_artifact_response_cleans_directory_when_client_send_fails(
    tmp_path: Path,
) -> None:
    directory = tmp_path / "output-test"
    directory.mkdir()
    audio_path = directory / "merged.mp3"
    audio_path.write_bytes(b"audio")
    response = ArtifactFileResponse(
        TemporaryArtifact(
            path=audio_path,
            filename="merged.mp3",
            media_type="audio/mpeg",
            directory=directory,
        )
    )

    async def receive() -> dict[str, Any]:
        return {"type": "http.request", "body": b"", "more_body": False}

    async def send(_message: dict[str, Any]) -> None:
        raise ConnectionError("client disconnected")

    with pytest.raises(ConnectionError, match="client disconnected"):
        await response(
            {
                "type": "http",
                "http_version": "1.1",
                "method": "GET",
                "path": "/download",
                "raw_path": b"/download",
                "query_string": b"",
                "headers": [],
                "server": ("testserver", 80),
                "client": ("testclient", 50000),
                "scheme": "http",
            },
            receive,
            send,
        )

    assert not directory.exists()
