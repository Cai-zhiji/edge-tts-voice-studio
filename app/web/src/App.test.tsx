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

describe("方案一基础用户流程", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("/api/health")) return jsonResponse({ status: "ok" });
        if (url.includes("/api/voices")) return jsonResponse(voices);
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

    expect(await screen.findByText("MP3 已生成并开始下载。")) .toBeInTheDocument();
    const synthesizeCall = vi.mocked(fetch).mock.calls.find(([url]) => String(url).includes("/api/synthesize"));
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
    await user.click(screen.getByRole("button", { name: "试听声音" }));

    expect(await screen.findByLabelText("试听音频"))
      .toHaveAttribute("src", "blob:voice-studio-audio");
  });

  it("在线服务失败时提供可恢复的错误信息", async () => {
    vi.mocked(fetch).mockImplementation(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("/api/health")) return jsonResponse({ status: "ok" });
      if (url.includes("/api/voices")) return jsonResponse(voices);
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

    expect(await screen.findByRole("alert")).toHaveTextContent("无法读取这个文件");
    expect(screen.queryByText("已导入 good.txt")).not.toBeInTheDocument();
  });
});
