from __future__ import annotations

import asyncio
import io
import time
import zipfile
from pathlib import Path

from fastapi.testclient import TestClient

from voice_studio.api import create_app
from voice_studio.models import SynthesisRequest, Voice
from voice_studio.provider import ProviderError


class FakeProvider:
    def __init__(self) -> None:
        self.requests: list[SynthesisRequest] = []
        self.fail_with: str | None = None
        self.fail_text: str | None = None
        self.delay = 0.0

    async def list_voices(self) -> list[Voice]:
        if self.fail_with:
            raise ProviderError(self.fail_with)
        return [
            Voice(
                short_name="zh-CN-XiaoxiaoNeural",
                friendly_name="晓晓",
                locale="zh-CN",
                gender="Female",
                status="GA",
            ),
            Voice(
                short_name="en-US-EmmaNeural",
                friendly_name="Emma",
                locale="en-US",
                gender="Female",
                status="GA",
            ),
        ]

    async def synthesize(self, request: SynthesisRequest) -> bytes:
        if self.delay:
            await asyncio.sleep(self.delay)
        if self.fail_with or (self.fail_text and self.fail_text in request.text):
            raise ProviderError(self.fail_with or "指定朗读段失败。")
        self.requests.append(request)
        return b"ID3-fake-mp3"


class FakeAudioMerger:
    def __init__(self) -> None:
        self.calls: list[list[str]] = []
        self.fail_with: str | None = None
        self.delay = 0.0

    async def merge(self, input_paths: list[Path], output_path: Path) -> None:
        self.calls.append([path.name for path in input_paths])
        if self.delay:
            await asyncio.sleep(self.delay)
        if self.fail_with:
            raise RuntimeError(self.fail_with)
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_bytes(b"complete-mp3")


class OrderedAudioMerger(FakeAudioMerger):
    async def merge(self, input_paths: list[Path], output_path: Path) -> None:
        self.calls.append([path.name for path in input_paths])
        output_path.parent.mkdir(parents=True, exist_ok=True)
        output_path.write_bytes(b"|".join(path.read_bytes() for path in input_paths))


def make_client() -> tuple[TestClient, FakeProvider]:
    provider = FakeProvider()
    return TestClient(create_app(provider)), provider


def wait_for_task(
    client: TestClient, task_id: str, statuses: set[str]
) -> dict[str, object]:
    deadline = time.monotonic() + 2
    detail = client.get(f"/api/tasks/{task_id}").json()
    while (
        detail["status"] not in statuses
        or (
            detail["status"] == "completed"
            and detail["merge_status"] not in {"ready", "failed"}
        )
    ) and time.monotonic() < deadline:
        time.sleep(0.01)
        detail = client.get(f"/api/tasks/{task_id}").json()
    return detail


def wait_for_full_audio(client: TestClient, task_id: str) -> dict[str, object]:
    deadline = time.monotonic() + 2
    detail = client.get(f"/api/tasks/{task_id}").json()
    while detail["merge_status"] != "ready" and time.monotonic() < deadline:
        time.sleep(0.01)
        detail = client.get(f"/api/tasks/{task_id}").json()
    return detail


def wait_for_merge_status(
    client: TestClient, task_id: str, status: str
) -> dict[str, object]:
    deadline = time.monotonic() + 2
    detail = client.get(f"/api/tasks/{task_id}").json()
    while detail["merge_status"] != status and time.monotonic() < deadline:
        time.sleep(0.01)
        detail = client.get(f"/api/tasks/{task_id}").json()
    return detail


def test_health_reports_local_service_ready() -> None:
    client, _ = make_client()

    response = client.get("/api/health")

    assert response.status_code == 200
    assert response.json() == {
        "status": "ok",
        "service": "voice-studio",
        "provider": "edge-tts",
        "provider_version": "7.2.8",
    }


def test_voices_returns_only_requested_locale() -> None:
    client, _ = make_client()

    response = client.get("/api/voices?locale=zh-CN")

    assert response.status_code == 200
    assert response.json() == [
        {
            "short_name": "zh-CN-XiaoxiaoNeural",
            "friendly_name": "晓晓",
            "locale": "zh-CN",
            "gender": "Female",
            "status": "GA",
        }
    ]


def test_preview_limits_text_and_forwards_voice_settings() -> None:
    client, provider = make_client()
    text = "朗读内容" * 80

    response = client.post(
        "/api/preview",
        json={
            "text": text,
            "voice": "zh-CN-XiaoxiaoNeural",
            "rate": -8,
            "pitch": 2,
            "volume": 5,
        },
    )

    assert response.status_code == 200
    assert response.headers["content-type"] == "audio/mpeg"
    assert response.content == b"ID3-fake-mp3"
    assert provider.requests == [
        SynthesisRequest(
            text=text[:200],
            voice="zh-CN-XiaoxiaoNeural",
            rate=-8,
            pitch=2,
            volume=5,
        )
    ]


def test_synthesize_returns_downloadable_mp3() -> None:
    client, provider = make_client()

    response = client.post(
        "/api/synthesize",
        json={
            "text": "这是一段需要生成的文本。",
            "voice": "zh-CN-XiaoxiaoNeural",
            "rate": 0,
            "pitch": 0,
            "volume": 0,
        },
    )

    assert response.status_code == 200
    assert response.content == b"ID3-fake-mp3"
    assert response.headers["content-disposition"] == 'attachment; filename="voice-studio.mp3"'
    assert provider.requests[0].text == "这是一段需要生成的文本。"


def test_invalid_request_is_rejected_before_provider_call() -> None:
    client, provider = make_client()

    response = client.post(
        "/api/synthesize",
        json={
            "text": "",
            "voice": "zh-CN-XiaoxiaoNeural",
            "rate": 80,
            "pitch": 0,
            "volume": 0,
        },
    )

    assert response.status_code == 422
    assert provider.requests == []


def test_provider_failure_becomes_recoverable_gateway_error() -> None:
    client, provider = make_client()
    provider.fail_with = "在线朗读服务暂时不可用，请稍后重试。"

    response = client.get("/api/voices")

    assert response.status_code == 502
    assert response.json() == {
        "detail": "在线朗读服务暂时不可用，请稍后重试。"
    }


def test_task_creation_generates_ordered_reading_segments(tmp_path: Path) -> None:
    provider = FakeProvider()
    app = create_app(
        provider,
        database_path=tmp_path / "voice-studio.db",
        output_root=tmp_path / "audio",
    )

    with TestClient(app) as client:
        response = client.post(
            "/api/tasks",
            json={
                "title": "测试文档",
                "text": "第一句话。第二句话！第三句？",
                "voice": "zh-CN-XiaoxiaoNeural",
                "rate": -4,
                "pitch": 0,
                "volume": 0,
            },
        )

        assert response.status_code == 202
        task_id = response.json()["id"]
        detail = wait_for_task(client, task_id, {"completed", "failed"})

        assert detail["status"] == "completed"
        assert detail["progress"] == 100
        assert [segment["text"] for segment in detail["segments"]] == [
            "第一句话。",
            "第二句话！",
            "第三句？",
        ]
        assert [segment["position"] for segment in detail["segments"]] == [1, 2, 3]
        assert [request.text for request in provider.requests] == [
            "第一句话。",
            "第二句话！",
            "第三句？",
        ]


def test_completed_task_provides_one_full_document_mp3(tmp_path: Path) -> None:
    merger = FakeAudioMerger()
    app = create_app(
        FakeProvider(),
        database_path=tmp_path / "voice-studio.db",
        output_root=tmp_path / "audio",
        audio_merger=merger,
    )

    with TestClient(app) as client:
        created = client.post(
            "/api/tasks",
            json={
                "title": "完整朗读",
                "text": "第一句话。第二句话。",
                "voice": "zh-CN-XiaoxiaoNeural",
            },
        ).json()
        completed = wait_for_task(client, created["id"], {"completed", "failed"})

        assert completed["status"] == "completed"
        assert completed["merge_status"] == "ready"
        assert merger.calls == [["0001.mp3", "0002.mp3"]]

        response = client.get(f"/api/tasks/{created['id']}/audio")
        assert response.status_code == 200
        assert response.content == b"complete-mp3"
        assert response.headers["content-type"] == "audio/mpeg"
        assert "filename*=utf-8''" in response.headers["content-disposition"].lower()


def test_failed_merge_keeps_segments_and_can_be_retried(tmp_path: Path) -> None:
    merger = FakeAudioMerger()
    merger.fail_with = "ffmpeg failed"
    app = create_app(
        FakeProvider(),
        database_path=tmp_path / "voice-studio.db",
        output_root=tmp_path / "audio",
        audio_merger=merger,
    )

    with TestClient(app) as client:
        created = client.post(
            "/api/tasks",
            json={
                "title": "重新合并",
                "text": "第一句话。第二句话。",
                "voice": "zh-CN-XiaoxiaoNeural",
            },
        ).json()
        task_id = created["id"]
        completed = wait_for_task(client, task_id, {"completed"})

        assert completed["merge_status"] == "failed"
        assert completed["merge_error"] == "完整音频合并失败，请稍后重新合并。"
        assert completed["completed_segments"] == 2
        assert client.get(f"/api/tasks/{task_id}/audio").status_code == 404

        merger.fail_with = None
        response = client.post(f"/api/tasks/{task_id}/merge")
        assert response.status_code == 202
        ready = wait_for_full_audio(client, task_id)

        assert ready["status"] == "completed"
        assert ready["merge_status"] == "ready"
        assert len(merger.calls) == 2


def test_remerge_keeps_completed_task_out_of_synthesis_lifecycle(tmp_path: Path) -> None:
    merger = FakeAudioMerger()
    app = create_app(
        FakeProvider(),
        database_path=tmp_path / "voice-studio.db",
        output_root=tmp_path / "audio",
        audio_merger=merger,
    )

    with TestClient(app) as client:
        created = client.post(
            "/api/tasks",
            json={
                "title": "独立合并状态",
                "text": "第一句话。第二句话。",
                "voice": "zh-CN-XiaoxiaoNeural",
            },
        ).json()
        wait_for_full_audio(client, created["id"])
        merger.delay = 0.2

        response = client.post(f"/api/tasks/{created['id']}/merge")

        assert response.status_code == 202
        assert response.json()["status"] == "completed"
        assert response.json()["merge_status"] == "merging"
        assert client.post(f"/api/tasks/{created['id']}/cancel").status_code == 409
        assert client.delete(f"/api/tasks/{created['id']}").status_code == 409


def test_interrupted_merge_is_requeued_after_service_restart(tmp_path: Path) -> None:
    database_path = tmp_path / "voice-studio.db"
    output_root = tmp_path / "audio"
    interrupted_merger = FakeAudioMerger()
    interrupted_merger.delay = 1
    first_app = create_app(
        FakeProvider(), database_path, output_root, audio_merger=interrupted_merger
    )

    with TestClient(first_app) as client:
        created = client.post(
            "/api/tasks",
            json={
                "title": "重启恢复合并",
                "text": "第一句话。第二句话。",
                "voice": "zh-CN-XiaoxiaoNeural",
            },
        ).json()
        interrupted = wait_for_merge_status(client, created["id"], "merging")
        assert interrupted["status"] == "completed"
        assert client.delete(f"/api/tasks/{created['id']}").status_code == 409

    recovered_merger = FakeAudioMerger()
    second_app = create_app(
        FakeProvider(), database_path, output_root, audio_merger=recovered_merger
    )
    with TestClient(second_app) as client:
        ready = wait_for_full_audio(client, created["id"])

        assert ready["status"] == "completed"
        assert ready["merge_status"] == "ready"
        assert recovered_merger.calls == [["0001.mp3", "0002.mp3"]]


def test_failed_task_retries_only_unfinished_reading_segments(tmp_path: Path) -> None:
    provider = FakeProvider()
    provider.fail_text = "失败"
    app = create_app(
        provider,
        database_path=tmp_path / "voice-studio.db",
        output_root=tmp_path / "audio",
    )

    with TestClient(app) as client:
        created = client.post(
            "/api/tasks",
            json={
                "title": "可恢复任务",
                "text": "已经完成。这里会失败。",
                "voice": "zh-CN-XiaoxiaoNeural",
            },
        ).json()
        task_id = created["id"]
        failed = wait_for_task(client, task_id, {"failed"})

        assert failed["completed_segments"] == 1
        assert failed["segments"][1]["status"] == "failed"

        provider.fail_text = None
        response = client.post(f"/api/tasks/{task_id}/retry")
        assert response.status_code == 202
        completed = wait_for_task(client, task_id, {"completed", "failed"})

        assert completed["status"] == "completed"
        assert completed["progress"] == 100
        assert completed["segments"][0]["attempts"] == 1
        assert completed["segments"][1]["attempts"] == 2


def test_archive_completed_moves_only_ready_tasks_to_history(tmp_path: Path) -> None:
    provider = FakeProvider()
    merger = FakeAudioMerger()
    app = create_app(
        provider,
        database_path=tmp_path / "voice-studio.db",
        output_root=tmp_path / "audio",
        audio_merger=merger,
    )

    with TestClient(app) as client:
        ready = client.post(
            "/api/tasks",
            json={
                "title": "可归档任务",
                "text": "完整音频已经就绪。",
                "voice": "zh-CN-XiaoxiaoNeural",
            },
        ).json()
        wait_for_full_audio(client, ready["id"])
        provider.fail_text = "失败"
        failed = client.post(
            "/api/tasks",
            json={
                "title": "仍需处理",
                "text": "这里会失败。",
                "voice": "zh-CN-XiaoxiaoNeural",
            },
        ).json()
        wait_for_task(client, failed["id"], {"failed"})

        response = client.post("/api/tasks/archive-completed")

        assert response.status_code == 200
        assert response.json() == {"archived_count": 1}
        assert [task["id"] for task in client.get("/api/tasks").json()] == [failed["id"]]
        history = client.get("/api/tasks?archived=true").json()
        assert [task["id"] for task in history] == [ready["id"]]
        assert history[0]["archived_at"] is not None


def test_batch_download_returns_all_complete_audio_with_unique_names(
    tmp_path: Path,
) -> None:
    merger = FakeAudioMerger()
    app = create_app(
        FakeProvider(),
        database_path=tmp_path / "voice-studio.db",
        output_root=tmp_path / "audio",
        audio_merger=merger,
    )

    with TestClient(app) as client:
        task_ids = []
        for title, text in [
            ("同名文档", "第一份完整音频。"),
            ("同名文档", "第二份完整音频。"),
            ("同名文档 (2)", "第三份完整音频。"),
        ]:
            created = client.post(
                "/api/tasks",
                json={
                    "title": title,
                    "text": text,
                    "voice": "zh-CN-XiaoxiaoNeural",
                },
            ).json()
            task_ids.append(created["id"])
            wait_for_full_audio(client, created["id"])

        response = client.post(
            "/api/outputs/batch-download", json={"task_ids": task_ids}
        )

        assert response.status_code == 200
        assert response.headers["content-type"] == "application/zip"
        with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
            assert archive.namelist() == [
                "同名文档.mp3",
                "同名文档 (2).mp3",
                "同名文档 (2) (2).mp3",
            ]
            assert [archive.read(name) for name in archive.namelist()] == [
                b"complete-mp3",
                b"complete-mp3",
                b"complete-mp3",
            ]
        assert list((tmp_path / "tmp").iterdir()) == []


def test_batch_download_rejects_duplicate_or_missing_tasks_without_partial_zip(
    tmp_path: Path,
) -> None:
    app = create_app(
        FakeProvider(),
        database_path=tmp_path / "voice-studio.db",
        output_root=tmp_path / "audio",
        audio_merger=FakeAudioMerger(),
    )

    with TestClient(app) as client:
        created = client.post(
            "/api/tasks",
            json={
                "title": "唯一成品",
                "text": "这条完整音频已经就绪。",
                "voice": "zh-CN-XiaoxiaoNeural",
            },
        ).json()
        wait_for_full_audio(client, created["id"])

        duplicate = client.post(
            "/api/outputs/batch-download",
            json={"task_ids": [created["id"], created["id"]]},
        )
        missing = client.post(
            "/api/outputs/batch-download",
            json={"task_ids": [created["id"], "missing-task"]},
        )

        assert duplicate.status_code == 422
        assert missing.status_code == 404
        assert missing.headers["content-type"].startswith("application/json")
        assert list((tmp_path / "tmp").iterdir()) == []


def test_merge_outputs_follows_selected_task_order_and_keeps_sources(
    tmp_path: Path,
) -> None:
    merger = OrderedAudioMerger()
    output_root = tmp_path / "audio"
    app = create_app(
        FakeProvider(),
        database_path=tmp_path / "voice-studio.db",
        output_root=output_root,
        audio_merger=merger,
    )

    with TestClient(app) as client:
        task_ids = []
        for title in ["第一章", "第二章"]:
            created = client.post(
                "/api/tasks",
                json={
                    "title": title,
                    "text": f"{title}的内容。",
                    "voice": "zh-CN-XiaoxiaoNeural",
                },
            ).json()
            task_ids.append(created["id"])
            wait_for_full_audio(client, created["id"])
        first_path = output_root / task_ids[0] / "complete.mp3"
        second_path = output_root / task_ids[1] / "complete.mp3"
        first_path.write_bytes(b"first")
        second_path.write_bytes(b"second")

        response = client.post(
            "/api/outputs/merge",
            json={"task_ids": [task_ids[1], task_ids[0]], "title": "章节合集"},
        )

        assert response.status_code == 200
        assert response.headers["content-type"] == "audio/mpeg"
        assert response.content == b"second|first"
        assert first_path.read_bytes() == b"first"
        assert second_path.read_bytes() == b"second"
        assert list((tmp_path / "tmp").iterdir()) == []


def test_merge_outputs_rejects_unready_task_without_leaving_temporary_files(
    tmp_path: Path,
) -> None:
    provider = FakeProvider()
    provider.delay = 0.2
    app = create_app(
        provider,
        database_path=tmp_path / "voice-studio.db",
        output_root=tmp_path / "audio",
        audio_merger=FakeAudioMerger(),
    )

    with TestClient(app) as client:
        first = client.post(
            "/api/tasks",
            json={"title": "等待一", "text": "还在生成。", "voice": "zh-CN-XiaoxiaoNeural"},
        ).json()
        second = client.post(
            "/api/tasks",
            json={"title": "等待二", "text": "仍在生成。", "voice": "zh-CN-XiaoxiaoNeural"},
        ).json()

        response = client.post(
            "/api/outputs/merge",
            json={"task_ids": [first["id"], second["id"]], "title": "未完成合集"},
        )

        assert response.status_code == 409
        assert list((tmp_path / "tmp").iterdir()) == []


def test_queued_task_can_be_cancelled_before_provider_call(tmp_path: Path) -> None:
    provider = FakeProvider()
    provider.delay = 0.15
    app = create_app(
        provider,
        database_path=tmp_path / "voice-studio.db",
        output_root=tmp_path / "audio",
    )

    with TestClient(app) as client:
        first = client.post(
            "/api/tasks",
            json={
                "title": "先生成",
                "text": "第一个任务。",
                "voice": "zh-CN-XiaoxiaoNeural",
            },
        ).json()
        second = client.post(
            "/api/tasks",
            json={
                "title": "等待取消",
                "text": "不应发送给服务。",
                "voice": "zh-CN-XiaoxiaoNeural",
            },
        ).json()

        response = client.post(f"/api/tasks/{second['id']}/cancel")

        assert response.status_code == 200
        assert response.json()["status"] == "cancelled"
        wait_for_task(client, first["id"], {"completed"})
        time.sleep(0.05)
        assert [request.text for request in provider.requests] == ["第一个任务。"]


def test_task_history_audio_and_delete_survive_service_restart(tmp_path: Path) -> None:
    database_path = tmp_path / "voice-studio.db"
    output_root = tmp_path / "audio"
    first_app = create_app(
        FakeProvider(), database_path=database_path, output_root=output_root
    )

    with TestClient(first_app) as client:
        created = client.post(
            "/api/tasks",
            json={
                "title": "持久化任务",
                "text": "保存这一句。",
                "voice": "zh-CN-XiaoxiaoNeural",
            },
        ).json()
        task_id = created["id"]
        assert wait_for_task(client, task_id, {"completed"})["status"] == "completed"

        audio = client.get(f"/api/tasks/{task_id}/segments/1/audio")
        assert audio.status_code == 200
        assert audio.content == b"ID3-fake-mp3"

    second_app = create_app(
        FakeProvider(), database_path=database_path, output_root=output_root
    )
    with TestClient(second_app) as client:
        history = client.get("/api/tasks")
        assert history.status_code == 200
        assert history.json()[0]["title"] == "持久化任务"

        response = client.delete(f"/api/tasks/{task_id}")
        assert response.status_code == 204
        assert client.get(f"/api/tasks/{task_id}").status_code == 404
        assert not (output_root / task_id).exists()


def test_completed_task_can_be_regenerated_as_new_history_item(tmp_path: Path) -> None:
    provider = FakeProvider()
    app = create_app(
        provider,
        database_path=tmp_path / "voice-studio.db",
        output_root=tmp_path / "audio",
    )

    with TestClient(app) as client:
        original = client.post(
            "/api/tasks",
            json={
                "title": "再次生成",
                "text": "保留原任务。",
                "voice": "zh-CN-XiaoxiaoNeural",
                "rate": 6,
            },
        ).json()
        wait_for_task(client, original["id"], {"completed"})

        response = client.post(f"/api/tasks/{original['id']}/regenerate")

        assert response.status_code == 202
        regenerated = wait_for_task(client, response.json()["id"], {"completed"})
        assert regenerated["id"] != original["id"]
        assert regenerated["title"] == "再次生成"
        assert regenerated["rate"] == 6
        assert len(client.get("/api/tasks").json()) == 2


def test_task_timeout_becomes_recoverable_failure(tmp_path: Path) -> None:
    provider = FakeProvider()
    provider.delay = 0.05
    app = create_app(
        provider,
        database_path=tmp_path / "voice-studio.db",
        output_root=tmp_path / "audio",
        segment_timeout_seconds=0.01,
    )

    with TestClient(app) as client:
        created = client.post(
            "/api/tasks",
            json={
                "title": "超时任务",
                "text": "这次生成会超时。",
                "voice": "zh-CN-XiaoxiaoNeural",
            },
        ).json()

        failed = wait_for_task(client, created["id"], {"failed"})
        assert failed["status"] == "failed"
        assert failed["error"] == "在线朗读超时，请检查网络后重试。"


def test_unexpected_task_failure_does_not_stop_following_tasks(
    tmp_path: Path, monkeypatch
) -> None:
    provider = FakeProvider()
    output_root = tmp_path / "audio"
    original_mkdir = Path.mkdir
    failed_once = False

    def flaky_mkdir(path: Path, *args, **kwargs) -> None:
        nonlocal failed_once
        if output_root in path.parents and not failed_once:
            failed_once = True
            raise OSError("disk unavailable")
        original_mkdir(path, *args, **kwargs)

    monkeypatch.setattr(Path, "mkdir", flaky_mkdir)
    app = create_app(
        provider,
        database_path=tmp_path / "voice-studio.db",
        output_root=output_root,
    )

    with TestClient(app) as client:
        first = client.post(
            "/api/tasks",
            json={
                "title": "写入失败",
                "text": "第一个任务。",
                "voice": "zh-CN-XiaoxiaoNeural",
            },
        ).json()
        second = client.post(
            "/api/tasks",
            json={
                "title": "继续处理",
                "text": "第二个任务。",
                "voice": "zh-CN-XiaoxiaoNeural",
            },
        ).json()

        failed = wait_for_task(client, first["id"], {"failed"})
        completed = wait_for_task(client, second["id"], {"completed", "failed"})

        assert failed["status"] == "failed"
        assert failed["error"] == "本地任务处理失败，请检查存储空间后重试。"
        assert completed["status"] == "completed"
