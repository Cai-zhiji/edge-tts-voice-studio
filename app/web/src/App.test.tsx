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
    created_at: "2026-08-12T08:00:00+00:00",
    updated_at: "2026-08-12T08:00:00+00:00",
    segments: [{ position: 1, text: body.text, status: "queued", attempts: 0, error: null, audio_ready: false }],
  };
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

    expect(await screen.findByRole("option", { name: /晓晓/ })).toBeInTheDocument();
    const generate = screen.getByRole("button", { name: "生成 MP3" });
    expect(generate).toBeDisabled();

    await user.type(screen.getByLabelText("朗读文本"), "这是一段测试文字。");
    await user.selectOptions(screen.getByLabelText("音色"), "zh-CN-YunxiNeural");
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

    await screen.findByRole("option", { name: /晓晓/ });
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

    await screen.findByRole("option", { name: /晓晓/ });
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

    expect(await screen.findByRole("option", { name: "晓晓 · zh-CN · 女声" })).toBeInTheDocument();
    expect(screen.queryByText("暂时无法加载音色。")).not.toBeInTheDocument();
  });

  it("文件导入失败时清除上一次成功提示", async () => {
    const user = userEvent.setup();
    render(<App />);
    await screen.findByRole("option", { name: /晓晓/ });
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
    await screen.findByRole("option", { name: /晓晓/ });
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

    await screen.findByRole("option", { name: /云希/ });
    expect(screen.getByLabelText("音色")).toHaveValue("zh-CN-YunxiNeural");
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

    expect(await screen.findByText("历史任务")).toBeInTheDocument();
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
