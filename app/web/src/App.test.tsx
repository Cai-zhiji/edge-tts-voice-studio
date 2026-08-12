import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import App from "./App";

const voices = [
  {
    short_name: "zh-CN-XiaoxiaoNeural",
    friendly_name: "Microsoft Xiaoxiao Online (Natural) - Chinese (Mainland)",
    locale: "zh-CN",
    gender: "Female",
    status: "GA",
  },
  {
    short_name: "zh-CN-YunxiNeural",
    friendly_name: "Microsoft Yunxi Online (Natural) - Chinese (Mainland)",
    locale: "zh-CN",
    gender: "Male",
    status: "GA",
  },
];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function taskResponse(body: Record<string, unknown>) {
  return {
    id: `task-${String(body.title ?? "test")}`,
    title: body.title,
    text: body.text,
    voice: body.voice,
    rate: body.rate ?? 0,
    pitch: body.pitch ?? 0,
    volume: body.volume ?? 0,
    status: "queued",
    progress: 0,
    total_segments: 1,
    completed_segments: 0,
    error: null,
    merge_status: "pending",
    merge_error: null,
    archived_at: null,
    created_at: "2026-08-12T08:00:00+00:00",
    updated_at: "2026-08-12T08:00:00+00:00",
    segments: [{ position: 1, text: body.text, status: "queued", attempts: 0, error: null, audio_ready: false }],
  };
}

async function waitForVoicePicker() {
  const trigger = await screen.findByRole("button", { name: "音色" });
  await waitFor(() => expect(trigger).toBeEnabled());
  return trigger;
}

describe("方案一基础用户流程", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes("/api/health")) return jsonResponse({ status: "ok" });
        if (url.includes("/api/voices")) return jsonResponse(voices);
        if (url.endsWith("/api/tasks")) {
          if (init?.method === "POST") {
            const body = JSON.parse(String(init.body)) as Record<string, unknown>;
            return jsonResponse(taskResponse(body), 202);
          }
          return jsonResponse([]);
        }
        return new Response(new Blob(["fake-mp3"], { type: "audio/mpeg" }), {
          status: 200,
          headers: { "Content-Type": "audio/mpeg" },
        });
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it("输入文字后可以生成 MP3", async () => {
    const user = userEvent.setup();
    render(<App />);

    const voicePicker = await waitForVoicePicker();
    const generate = screen.getByRole("button", { name: "生成 MP3" });
    expect(generate).toBeDisabled();

    await user.type(screen.getByLabelText("朗读文本"), "这是一段测试文字。");
    await user.click(voicePicker);
    await user.click(screen.getByRole("option", { name: /云希/ }));
    fireEvent.change(screen.getByLabelText("语速"), { target: { value: "12" } });
    await user.click(generate);

    expect(await screen.findByText("已创建 1 个合成任务。")) .toBeInTheDocument();
    const synthesizeCall = vi.mocked(fetch).mock.calls.find(([url, init]) => String(url).endsWith("/api/tasks") && init?.method === "POST");
    expect(synthesizeCall).toBeDefined();
    expect(JSON.parse(String(synthesizeCall?.[1]?.body))).toMatchObject({
      text: "这是一段测试文字。",
      voice: "zh-CN-YunxiNeural",
      rate: 12,
    });
  });

  it("可以试听并显示音频播放器", async () => {
    const user = userEvent.setup();
    render(<App />);

    await waitForVoicePicker();
    await user.type(screen.getByLabelText("朗读文本"), "试听这一句话。");
    await user.click(screen.getByRole("button", { name: "试听当前文档" }));

    expect(await screen.findByLabelText("试听音频"))
      .toHaveAttribute("src", "blob:voice-studio-audio");
  });

  it("在线服务失败时提供可恢复的错误信息", async () => {
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/health")) return jsonResponse({ status: "ok" });
      if (url.includes("/api/voices")) return jsonResponse(voices);
      if (url.endsWith("/api/tasks") && init?.method !== "POST") return jsonResponse([]);
      return jsonResponse({ detail: "在线朗读服务暂时不可用，请稍后重试。" }, 502);
    });
    const user = userEvent.setup();
    render(<App />);

    await waitForVoicePicker();
    await user.type(screen.getByLabelText("朗读文本"), "会失败的测试文字。");
    await user.click(screen.getByRole("button", { name: "生成 MP3" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("在线朗读服务暂时不可用，请稍后重试。");
    });
    expect(screen.getByRole("button", { name: "生成 MP3" })).toBeEnabled();
  });

  it("音色加载失败后可以在页面内重试", async () => {
    let voiceAttempts = 0;
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/health")) return jsonResponse({ status: "ok" });
      if (url.includes("/api/voices")) {
        voiceAttempts += 1;
        return voiceAttempts === 1
          ? jsonResponse({ detail: "暂时无法加载音色。" }, 502)
          : jsonResponse(voices);
      }
      if (url.endsWith("/api/tasks")) return jsonResponse([]);
      return new Response(new Blob(["fake-mp3"], { type: "audio/mpeg" }));
    });
    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByRole("alert")).toHaveTextContent("暂时无法加载音色。");
    await user.click(screen.getByRole("button", { name: "重新加载音色" }));

    const voicePicker = await waitForVoicePicker();
    await user.click(voicePicker);
    expect(await screen.findByRole("option", { name: /晓晓.*普通话.*女声/ })).toBeInTheDocument();
    expect(screen.queryByText("暂时无法加载音色。")).not.toBeInTheDocument();
  });

  it("文件导入失败时清除上一次成功提示", async () => {
    const user = userEvent.setup();
    render(<App />);
    await waitForVoicePicker();
    const input = screen.getByLabelText("导入 TXT / MD");
    const goodFile = new File(["第一份内容"], "good.txt", { type: "text/plain" });
    Object.defineProperty(goodFile, "text", { value: vi.fn().mockResolvedValue("第一份内容") });
    await user.upload(input, goodFile);
    expect(await screen.findByText("已导入 good.txt")).toBeInTheDocument();

    const badFile = new File(["broken"], "bad.txt", { type: "text/plain" });
    Object.defineProperty(badFile, "text", { value: vi.fn().mockRejectedValue(new Error("read failed")) });
    await user.upload(input, badFile);

    expect(await screen.findByRole("alert")).toHaveTextContent("无法读取文件");
    expect(screen.queryByText("已导入 good.txt")).not.toBeInTheDocument();
  });

  it("可以批量导入 TXT 和 MD 并为每个文档创建合成任务", async () => {
    const user = userEvent.setup();
    render(<App />);
    await waitForVoicePicker();
    const input = screen.getByLabelText("导入 TXT / MD");
    const first = new File(["甲文内容。"], "甲.txt", { type: "text/plain" });
    const second = new File(["乙文内容。"], "乙.md", { type: "text/markdown" });
    Object.defineProperty(first, "text", { value: vi.fn().mockResolvedValue("甲文内容。") });
    Object.defineProperty(second, "text", { value: vi.fn().mockResolvedValue("乙文内容。") });

    await user.upload(input, [first, second]);

    expect(await screen.findByRole("button", { name: "甲.txt" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "乙.md" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /生成 2 个任务/ }));
    await waitFor(() => {
      const taskCalls = vi.mocked(fetch).mock.calls.filter(([url, init]) => String(url).endsWith("/api/tasks") && init?.method === "POST");
      expect(taskCalls).toHaveLength(2);
    });
  });

  it("显示失败任务进度并允许重试", async () => {
    const failedTask = {
      ...taskResponse({ title: "失败任务", text: "第一句。第二句。", voice: "zh-CN-XiaoxiaoNeural" }),
      id: "failed-task",
      status: "failed",
      progress: 50,
      total_segments: 2,
      completed_segments: 1,
      error: "第二个朗读段生成失败。",
    };
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/health")) return jsonResponse({ status: "ok" });
      if (url.includes("/api/voices")) return jsonResponse(voices);
      if (url.endsWith("/api/tasks")) return jsonResponse([failedTask]);
      if (url.endsWith("/api/tasks/failed-task/retry") && init?.method === "POST") {
        return jsonResponse({ ...failedTask, status: "queued", error: null }, 202);
      }
      return jsonResponse(failedTask);
    });
    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByText("失败任务")).toBeInTheDocument();
    expect(screen.getByLabelText("失败任务进度")).toHaveValue(50);
    expect(screen.getByText("第二个朗读段生成失败。")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /重试/ }));

    expect(vi.mocked(fetch).mock.calls.some(([url, init]) => (
      String(url).endsWith("/api/tasks/failed-task/retry") && init?.method === "POST"
    ))).toBe(true);
  });

  it("恢复浏览器中保存的语音预设", async () => {
    localStorage.setItem("voice-studio-preset", JSON.stringify({
      voice: "zh-CN-YunxiNeural",
      rate: 15,
      pitch: -3,
      volume: 8,
    }));
    render(<App />);

    const voicePicker = await waitForVoicePicker();
    expect(voicePicker).toHaveAttribute("data-value", "zh-CN-YunxiNeural");
    expect(voicePicker).toHaveTextContent("云希");
    expect(screen.getByLabelText("语速")).toHaveValue("15");
    fireEvent.click(screen.getByRole("button", { name: /更多声音设置/ }));
    expect(screen.getByLabelText("音调")).toHaveValue("-3");
    expect(screen.getByLabelText("音量")).toHaveValue("8");
  });

  it("可以从已完成的历史任务重新生成", async () => {
    const completedTask = {
      ...taskResponse({ title: "历史任务", text: "再读一次。", voice: "zh-CN-XiaoxiaoNeural" }),
      id: "completed-task",
      status: "completed",
      progress: 100,
      completed_segments: 1,
    };
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/health")) return jsonResponse({ status: "ok" });
      if (url.includes("/api/voices")) return jsonResponse(voices);
      if (url.endsWith("/api/tasks")) return jsonResponse([completedTask]);
      if (url.endsWith("/api/tasks/completed-task/regenerate") && init?.method === "POST") {
        return jsonResponse({ ...completedTask, id: "regenerated-task", status: "queued", progress: 0 }, 202);
      }
      return jsonResponse(completedTask);
    });
    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByRole("heading", { name: "历史任务", level: 3 })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /重新生成/ }));

    expect(vi.mocked(fetch).mock.calls.some(([url, init]) => (
      String(url).endsWith("/api/tasks/completed-task/regenerate") && init?.method === "POST"
    ))).toBe(true);
  });

  it("任务合并完成后优先提供完整 MP3 下载", async () => {
    const completedTask = {
      ...taskResponse({ title: "完整音频", text: "第一句。第二句。", voice: "zh-CN-XiaoxiaoNeural" }),
      id: "complete-task",
      status: "completed",
      progress: 100,
      completed_segments: 2,
      total_segments: 2,
      merge_status: "ready",
    };
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/health")) return jsonResponse({ status: "ok" });
      if (url.includes("/api/voices")) return jsonResponse(voices);
      if (url.endsWith("/api/tasks")) return jsonResponse([completedTask]);
      return jsonResponse(completedTask);
    });
    render(<App />);

    expect(await screen.findByRole("link", { name: /下载完整 MP3/ }))
      .toHaveAttribute("href", "/api/tasks/complete-task/audio");
    expect(screen.getByText("完整音频已就绪")).toBeInTheDocument();
  });

  it("完整音频合并失败后保留任务并允许重新合并", async () => {
    const failedMergeTask = {
      ...taskResponse({ title: "待重新合并", text: "第一句。第二句。", voice: "zh-CN-XiaoxiaoNeural" }),
      id: "merge-failed-task",
      status: "completed",
      progress: 100,
      completed_segments: 2,
      total_segments: 2,
      merge_status: "failed",
      merge_error: "完整音频合并失败，请确认 FFmpeg 已安装。",
    };
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/health")) return jsonResponse({ status: "ok" });
      if (url.includes("/api/voices")) return jsonResponse(voices);
      if (url.endsWith("/api/tasks")) return jsonResponse([failedMergeTask]);
      if (url.endsWith("/api/tasks/merge-failed-task/merge") && init?.method === "POST") {
        return jsonResponse({ ...failedMergeTask, merge_status: "merging", merge_error: null }, 202);
      }
      return jsonResponse(failedMergeTask);
    });
    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByText("完整音频合并失败，请确认 FFmpeg 已安装。")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "重新合并" }));

    expect(vi.mocked(fetch).mock.calls.some(([url, init]) => (
      String(url).endsWith("/api/tasks/merge-failed-task/merge") && init?.method === "POST"
    ))).toBe(true);
  });

  it("完整音频正在合并时不提供删除操作", async () => {
    const mergingTask = {
      ...taskResponse({ title: "正在合并", text: "第一句。第二句。", voice: "zh-CN-XiaoxiaoNeural" }),
      id: "merging-task",
      status: "completed",
      progress: 100,
      completed_segments: 2,
      total_segments: 2,
      merge_status: "merging",
    };
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/health")) return jsonResponse({ status: "ok" });
      if (url.includes("/api/voices")) return jsonResponse(voices);
      if (url.endsWith("/api/tasks")) return jsonResponse([mergingTask]);
      return jsonResponse(mergingTask);
    });
    render(<App />);

    expect(await screen.findByText(/正在合并完整音频/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "删除" })).not.toBeInTheDocument();
  });

  it("清除已完成后可以在历史任务视图继续查看", async () => {
    const completedTask = {
      ...taskResponse({ title: "待归档文档", text: "已经生成。", voice: "zh-CN-XiaoxiaoNeural" }),
      id: "archive-task",
      status: "completed",
      progress: 100,
      completed_segments: 1,
      merge_status: "ready",
    };
    let archived = false;
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/health")) return jsonResponse({ status: "ok" });
      if (url.includes("/api/voices")) return jsonResponse(voices);
      if (url === "/api/tasks/archive-completed" && init?.method === "POST") {
        archived = true;
        return jsonResponse({ archived_count: 1 });
      }
      if (url === "/api/tasks?archived=true") {
        return jsonResponse(archived ? [{ ...completedTask, archived_at: "2026-08-12T09:00:00+00:00" }] : []);
      }
      if (url === "/api/tasks") return jsonResponse(archived ? [] : [completedTask]);
      return jsonResponse(completedTask);
    });
    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByText("待归档文档")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "清除已完成" }));
    expect(await screen.findByText("已将 1 个任务移入历史任务。")).toBeInTheDocument();
    expect(screen.queryByText("待归档文档")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "历史任务" }));
    expect(await screen.findByText("待归档文档")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "历史任务" })).toBeInTheDocument();
  });

  it("可以选择多个完整音频并批量下载 ZIP", async () => {
    const tasks = ["甲文", "乙文"].map((title, index) => ({
      ...taskResponse({ title, text: `${title}内容。`, voice: "zh-CN-XiaoxiaoNeural" }),
      id: `ready-${index + 1}`,
      status: "completed",
      progress: 100,
      completed_segments: 1,
      merge_status: "ready",
    }));
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/health")) return jsonResponse({ status: "ok" });
      if (url.includes("/api/voices")) return jsonResponse(voices);
      if (url === "/api/tasks") return jsonResponse(tasks);
      if (url === "/api/outputs/batch-download" && init?.method === "POST") {
        return new Response(new Blob(["zip-data"], { type: "application/zip" }), {
          headers: {
            "Content-Type": "application/zip",
            "Content-Disposition": "attachment; filename=voice-studio-audio.zip",
          },
        });
      }
      return jsonResponse({});
    });
    const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const user = userEvent.setup();
    render(<App />);

    await user.click(await screen.findByRole("checkbox", { name: "选择 甲文" }));
    await user.click(screen.getByRole("checkbox", { name: "选择 乙文" }));
    expect(screen.getByText("同名文档会在 ZIP 内自动追加序号。")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "批量下载（2）" }));

    const call = vi.mocked(fetch).mock.calls.find(([url]) => String(url) === "/api/outputs/batch-download");
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({ task_ids: ["ready-1", "ready-2"] });
    expect(click).toHaveBeenCalledOnce();
  });

  it("历史任务可以调整音频顺序后合并下载", async () => {
    const archivedTasks = ["第一条", "第二条"].map((title, index) => ({
      ...taskResponse({ title, text: `${title}内容。`, voice: "zh-CN-XiaoxiaoNeural" }),
      id: `archived-${index + 1}`,
      status: "completed",
      progress: 100,
      completed_segments: 1,
      merge_status: "ready",
      archived_at: "2026-08-12T09:00:00+00:00",
    }));
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/health")) return jsonResponse({ status: "ok" });
      if (url.includes("/api/voices")) return jsonResponse(voices);
      if (url === "/api/tasks") return jsonResponse([]);
      if (url === "/api/tasks?archived=true") return jsonResponse(archivedTasks);
      if (url === "/api/outputs/merge" && init?.method === "POST") {
        return new Response(new Blob(["merged"], { type: "audio/mpeg" }), {
          headers: { "Content-Type": "audio/mpeg", "Content-Disposition": "attachment; filename=merged.mp3" },
        });
      }
      return jsonResponse({});
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("button", { name: "历史任务" }));
    await user.click(await screen.findByRole("checkbox", { name: "选择 第一条" }));
    expect(screen.getByText("至少选择 2 条完整音频才能合并。")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "合并并下载" })).toBeDisabled();
    await user.click(screen.getByRole("checkbox", { name: "选择 第一条" }));
    await user.click(await screen.findByRole("button", { name: "全选" }));
    expect(screen.getByRole("checkbox", { name: "选择 第一条" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "选择 第二条" })).toBeChecked();
    await user.click(screen.getByRole("button", { name: "上移 第二条" }));
    await user.clear(screen.getByLabelText("合并音频标题"));
    await user.type(screen.getByLabelText("合并音频标题"), "课程合集");
    await user.click(screen.getByRole("button", { name: "合并并下载" }));

    const call = vi.mocked(fetch).mock.calls.find(([url]) => String(url) === "/api/outputs/merge");
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({
      task_ids: ["archived-2", "archived-1"],
      title: "课程合集",
    });
  });

  it("历史任务可以按文件名自然顺序编排音频", async () => {
    const archivedTasks = ["第10章.txt", "第2章.txt", "第1章.txt"].map((title, index) => ({
      ...taskResponse({ title, text: `${title}内容。`, voice: "zh-CN-XiaoxiaoNeural" }),
      id: `filename-${index + 1}`,
      status: "completed",
      progress: 100,
      completed_segments: 1,
      merge_status: "ready",
      archived_at: "2026-08-12T09:00:00+00:00",
    }));
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/health")) return jsonResponse({ status: "ok" });
      if (url.includes("/api/voices")) return jsonResponse(voices);
      if (url === "/api/tasks") return jsonResponse([]);
      if (url === "/api/tasks?archived=true") return jsonResponse(archivedTasks);
      if (url === "/api/outputs/merge" && init?.method === "POST") {
        return new Response(new Blob(["merged"], { type: "audio/mpeg" }));
      }
      return jsonResponse({});
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("button", { name: "历史任务" }));
    await user.click(await screen.findByRole("button", { name: "全选" }));
    await user.click(screen.getByRole("button", { name: "按文件名排序" }));
    await user.click(screen.getByRole("button", { name: "合并并下载" }));

    const call = vi.mocked(fetch).mock.calls.find(([url]) => String(url) === "/api/outputs/merge");
    expect(JSON.parse(String(call?.[1]?.body))).toMatchObject({
      task_ids: ["filename-3", "filename-2", "filename-1"],
    });
  });

  it("没有活动任务时停止轮询", async () => {
    const completedTask = {
      ...taskResponse({ title: "静止任务", text: "已经完成。", voice: "zh-CN-XiaoxiaoNeural" }),
      id: "idle-completed-task",
      status: "completed",
      progress: 100,
      completed_segments: 1,
      merge_status: "ready",
    };
    let taskListCalls = 0;
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/health")) return jsonResponse({ status: "ok" });
      if (url.includes("/api/voices")) return jsonResponse(voices);
      if (url === "/api/tasks") {
        taskListCalls += 1;
        return jsonResponse([completedTask]);
      }
      return jsonResponse(completedTask);
    });
    render(<App />);

    expect(await screen.findByText("静止任务")).toBeInTheDocument();
    await new Promise((resolve) => setTimeout(resolve, 1_200));

    expect(taskListCalls).toBe(1);
  });

  it("历史任务永久删除前需要确认", async () => {
    const archivedTask = {
      ...taskResponse({ title: "待删除历史", text: "历史内容。", voice: "zh-CN-XiaoxiaoNeural" }),
      id: "archived-delete",
      status: "completed",
      progress: 100,
      completed_segments: 1,
      merge_status: "ready",
      archived_at: "2026-08-12T09:00:00+00:00",
    };
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/health")) return jsonResponse({ status: "ok" });
      if (url.includes("/api/voices")) return jsonResponse(voices);
      if (url === "/api/tasks") return jsonResponse([]);
      if (url === "/api/tasks?archived=true") return jsonResponse([archivedTask]);
      if (url === "/api/tasks/archived-delete" && init?.method === "DELETE") return new Response(null, { status: 204 });
      return jsonResponse(archivedTask);
    });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("button", { name: "历史任务" }));
    expect(await screen.findByText("待删除历史")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "删除" }));
    expect(confirm).toHaveBeenCalledWith("永久删除“待删除历史”及其本地音频？此操作不可恢复。");
    expect(vi.mocked(fetch).mock.calls.some(([url, init]) => String(url) === "/api/tasks/archived-delete" && init?.method === "DELETE")).toBe(false);
  });

  it("历史任务可以全选并批量删除", async () => {
    let archivedTasks = ["第一条历史", "第二条历史"].map((title, index) => ({
      ...taskResponse({ title, text: `${title}内容。`, voice: "zh-CN-XiaoxiaoNeural" }),
      id: `batch-delete-${index + 1}`,
      status: "completed",
      progress: 100,
      completed_segments: 1,
      merge_status: "ready",
      archived_at: "2026-08-12T09:00:00+00:00",
    }));
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/api/health")) return jsonResponse({ status: "ok" });
      if (url.includes("/api/voices")) return jsonResponse(voices);
      if (url === "/api/tasks") return jsonResponse([]);
      if (url === "/api/tasks?archived=true") return jsonResponse(archivedTasks);
      if (url.startsWith("/api/tasks/batch-delete-") && init?.method === "DELETE") {
        archivedTasks = archivedTasks.filter((task) => `/api/tasks/${task.id}` !== url);
        return new Response(null, { status: 204 });
      }
      return jsonResponse({});
    });
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("button", { name: "历史任务" }));
    expect(await screen.findByText("第一条历史")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "全选" }));
    expect(screen.getByRole("checkbox", { name: "选择 第一条历史" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "选择 第二条历史" })).toBeChecked();
    await user.click(screen.getByRole("button", { name: "批量删除（2）" }));

    expect(confirm).toHaveBeenCalledWith("永久删除已选择的 2 个历史任务及其本地音频？此操作不可恢复。");
    await waitFor(() => {
      expect(screen.queryByText("第一条历史")).not.toBeInTheDocument();
      expect(screen.queryByText("第二条历史")).not.toBeInTheDocument();
    });
    expect(screen.getByText("已删除 2 个历史任务。")).toBeInTheDocument();
  });

  it("历史任务全选不受音频处理数量上限影响", async () => {
    const archivedTasks = Array.from({ length: 51 }, (_, index) => ({
      ...taskResponse({ title: `历史任务 ${index + 1}`, text: "历史内容。", voice: "zh-CN-XiaoxiaoNeural" }),
      id: `select-all-${index + 1}`,
      status: "completed",
      progress: 100,
      completed_segments: 1,
      merge_status: "ready",
      archived_at: "2026-08-12T09:00:00+00:00",
    }));
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/health")) return jsonResponse({ status: "ok" });
      if (url.includes("/api/voices")) return jsonResponse(voices);
      if (url === "/api/tasks") return jsonResponse([]);
      if (url === "/api/tasks?archived=true") return jsonResponse(archivedTasks);
      return jsonResponse({});
    });
    const user = userEvent.setup();
    render(<App />);

    await user.click(screen.getByRole("button", { name: "历史任务" }));
    expect(await screen.findByText("历史任务 51")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "全选" }));

    expect(screen.getByRole("button", { name: "批量删除（51）" })).toBeEnabled();
    expect(document.querySelector(".selection-count")).toHaveTextContent("已选择 50 条完整音频");
  });

  it("展开的朗读段会随任务轮询更新", async () => {
    let taskPolls = 0;
    const running = {
      ...taskResponse({ title: "进行中任务", text: "等待完成。", voice: "zh-CN-XiaoxiaoNeural" }),
      id: "running-task",
      status: "running",
      progress: 0,
      segments: [{ position: 1, text: "等待完成。", status: "running", attempts: 1, error: null, audio_ready: false }],
    };
    const completed = {
      ...running,
      status: "completed",
      progress: 100,
      completed_segments: 1,
      segments: [{ position: 1, text: "等待完成。", status: "completed", attempts: 1, error: null, audio_ready: true }],
    };
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/health")) return jsonResponse({ status: "ok" });
      if (url.includes("/api/voices")) return jsonResponse(voices);
      if (url === "/api/tasks") {
        taskPolls += 1;
        return jsonResponse([taskPolls > 1 ? completed : running]);
      }
      if (url === "/api/tasks/running-task") return jsonResponse(taskPolls > 1 ? completed : running);
      return jsonResponse({});
    });
    const user = userEvent.setup();
    render(<App />);

    expect(await screen.findByText("进行中任务")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "查看朗读段" }));
    expect(screen.getByText("生成中", { selector: "small" })).toBeInTheDocument();

    await waitFor(() => {
      expect(screen.getByRole("link", { name: "下载" })).toBeInTheDocument();
    }, { timeout: 2_500 });
  });
});
