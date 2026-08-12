export type Voice = {
  short_name: string;
  friendly_name: string;
  locale: string;
  gender: string;
  status: string;
};

export type SynthesisSettings = {
  text: string;
  voice: string;
  rate: number;
  pitch: number;
  volume: number;
};

export async function checkHealth(): Promise<boolean> {
  try {
    const response = await fetch("/api/health");
    return response.ok;
  } catch {
    return false;
  }
}

export async function getVoices(): Promise<Voice[]> {
  const response = await fetch("/api/voices?locale=zh-CN");
  if (!response.ok) throw await apiError(response);
  return response.json() as Promise<Voice[]>;
}

export async function createAudio(
  mode: "preview" | "synthesize",
  settings: SynthesisSettings,
): Promise<Blob> {
  const response = await fetch(`/api/${mode}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(settings),
  });
  if (!response.ok) throw await apiError(response);
  return response.blob();
}

async function apiError(response: Response): Promise<Error> {
  try {
    const body = (await response.json()) as { detail?: string };
    if (body.detail) return new Error(body.detail);
  } catch {
    // Fall through to the stable generic message.
  }
  return new Error("本地服务请求失败，请确认服务已启动后重试。");
}
