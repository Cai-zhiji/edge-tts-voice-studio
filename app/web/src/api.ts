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

export type TaskStatus = "queued" | "running" | "completed" | "failed" | "cancelled";
export type MergeStatus = "pending" | "merging" | "ready" | "failed";

export type TaskSummary = {
  id: string;
  title: string;
  status: TaskStatus;
  progress: number;
  total_segments: number;
  completed_segments: number;
  error: string | null;
  merge_status: MergeStatus;
  merge_error: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

export type TaskSegment = {
  position: number;
  text: string;
  status: TaskStatus;
  attempts: number;
  error: string | null;
  audio_ready: boolean;
};

export type TaskDetail = TaskSummary & SynthesisSettings & {
  segments: TaskSegment[];
};

export type DownloadArtifact = {
  blob: Blob;
  filename: string;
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

export async function createTask(
  title: string,
  settings: SynthesisSettings,
): Promise<TaskDetail> {
  const response = await fetch("/api/tasks", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ title, ...settings }),
  });
  if (!response.ok) throw await apiError(response);
  return response.json() as Promise<TaskDetail>;
}

export async function getTasks(archived = false): Promise<TaskSummary[]> {
  const response = await fetch(archived ? "/api/tasks?archived=true" : "/api/tasks");
  if (!response.ok) throw await apiError(response);
  return response.json() as Promise<TaskSummary[]>;
}

export async function archiveCompletedTasks(): Promise<number> {
  const response = await fetch("/api/tasks/archive-completed", { method: "POST" });
  if (!response.ok) throw await apiError(response);
  const result = await response.json() as { archived_count: number };
  return result.archived_count;
}

export async function downloadBatch(taskIds: string[]): Promise<DownloadArtifact> {
  return requestArtifact(
    "/api/outputs/batch-download",
    { task_ids: taskIds },
    "声笺-完整音频.zip",
  );
}

export async function mergeOutputs(taskIds: string[], title: string): Promise<DownloadArtifact> {
  return requestArtifact(
    "/api/outputs/merge",
    { task_ids: taskIds, title },
    `${title.trim() || "声笺-合并音频"}.mp3`,
  );
}

export async function getTask(taskId: string): Promise<TaskDetail> {
  const response = await fetch(`/api/tasks/${taskId}`);
  if (!response.ok) throw await apiError(response);
  return response.json() as Promise<TaskDetail>;
}

export async function cancelTask(taskId: string): Promise<TaskDetail> {
  return mutateTask(`/api/tasks/${taskId}/cancel`, "POST");
}

export async function retryTask(taskId: string): Promise<TaskDetail> {
  return mutateTask(`/api/tasks/${taskId}/retry`, "POST");
}

export async function regenerateTask(taskId: string): Promise<TaskDetail> {
  return mutateTask(`/api/tasks/${taskId}/regenerate`, "POST");
}

export async function mergeTask(taskId: string): Promise<TaskDetail> {
  return mutateTask(`/api/tasks/${taskId}/merge`, "POST");
}

export async function deleteTask(taskId: string): Promise<void> {
  const response = await fetch(`/api/tasks/${taskId}`, { method: "DELETE" });
  if (!response.ok) throw await apiError(response);
}

export function segmentAudioUrl(taskId: string, position: number): string {
  return `/api/tasks/${taskId}/segments/${position}/audio`;
}

export function fullAudioUrl(taskId: string): string {
  return `/api/tasks/${taskId}/audio`;
}

async function mutateTask(url: string, method: "POST"): Promise<TaskDetail> {
  const response = await fetch(url, { method });
  if (!response.ok) throw await apiError(response);
  return response.json() as Promise<TaskDetail>;
}

async function requestArtifact(
  url: string,
  body: Record<string, unknown>,
  fallbackFilename: string,
): Promise<DownloadArtifact> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw await apiError(response);
  return {
    blob: await response.blob(),
    filename: responseFilename(response.headers.get("Content-Disposition")) ?? fallbackFilename,
  };
}

function responseFilename(disposition: string | null): string | null {
  if (!disposition) return null;
  const encoded = disposition.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if (encoded) {
    try { return decodeURIComponent(encoded); } catch { return encoded; }
  }
  return disposition.match(/filename="?([^";]+)"?/i)?.[1] ?? null;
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
