import { ChangeEvent, useCallback, useEffect, useMemo, useState } from "react";
import {
  AudioLines,
  Check,
  ChevronDown,
  Download,
  FileAudio,
  ListMusic,
  LoaderCircle,
  Play,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Upload,
  Volume2,
  X,
} from "lucide-react";

import {
  cancelTask,
  checkHealth,
  createAudio,
  createTask,
  deleteTask,
  getTask,
  getTasks,
  getVoices,
  regenerateTask,
  retryTask,
  segmentAudioUrl,
  type SynthesisSettings,
  type TaskDetail,
  type TaskStatus,
  type TaskSummary,
  type Voice,
} from "./api";

type Action = "idle" | "preview" | "synthesize";
type DraftDocument = { id: string; title: string; text: string };
type Preset = Pick<SynthesisSettings, "voice" | "rate" | "pitch" | "volume">;

const MAX_TEXT_LENGTH = 20_000;
const PRESET_KEY = "voice-studio-preset";
const CHINESE_VOICE_NAMES: Record<string, string> = {
  "zh-CN-XiaoxiaoNeural": "晓晓",
  "zh-CN-XiaoyiNeural": "晓伊",
  "zh-CN-YunjianNeural": "云健",
  "zh-CN-YunxiNeural": "云希",
  "zh-CN-YunxiaNeural": "云夏",
  "zh-CN-YunyangNeural": "云扬",
};

let nextDraftId = 1;

export default function App() {
  const preset = useMemo(loadPreset, []);
  const [documents, setDocuments] = useState<DraftDocument[]>([newDraft()]);
  const [activeDocumentId, setActiveDocumentId] = useState(documents[0].id);
  const [voices, setVoices] = useState<Voice[]>([]);
  const [voice, setVoice] = useState(preset.voice);
  const [rate, setRate] = useState(preset.rate);
  const [pitch, setPitch] = useState(preset.pitch);
  const [volume, setVolume] = useState(preset.volume);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [serviceReady, setServiceReady] = useState<boolean | null>(null);
  const [voicesLoading, setVoicesLoading] = useState(true);
  const [voicesError, setVoicesError] = useState("");
  const [action, setAction] = useState<Action>("idle");
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [previewUrl, setPreviewUrl] = useState("");
  const [tasks, setTasks] = useState<TaskSummary[]>([]);
  const [historyError, setHistoryError] = useState("");
  const [expandedTasks, setExpandedTasks] = useState<Record<string, TaskDetail>>({});

  const activeDocument = documents.find((item) => item.id === activeDocumentId) ?? documents[0];
  const readyDocuments = documents.filter((item) => item.text.trim());
  const totalCharacters = documents.reduce((total, item) => total + item.text.length, 0);
  const estimatedSeconds = totalCharacters ? Math.max(1, Math.ceil(totalCharacters / 6)) : 0;

  const loadVoices = useCallback(async () => {
    setVoicesLoading(true);
    setVoicesError("");
    try {
      const available = await getVoices();
      setVoices(available);
      setVoice((current) => {
        if (available.some((item) => item.short_name === current)) return current;
        const preferred = available.find((item) => item.short_name === "zh-CN-XiaoxiaoNeural");
        return (preferred ?? available[0])?.short_name ?? "";
      });
    } catch (reason) {
      setVoices([]);
      setVoice("");
      setVoicesError(messageFrom(reason));
    } finally {
      setVoicesLoading(false);
    }
  }, []);

  const refreshTasks = useCallback(async () => {
    try {
      setTasks(await getTasks());
      setHistoryError("");
    } catch (reason) {
      setHistoryError(messageFrom(reason));
    }
  }, []);

  useEffect(() => {
    let active = true;
    void checkHealth().then((ready) => {
      if (active) setServiceReady(ready);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => { void loadVoices(); }, [loadVoices]);

  useEffect(() => {
    void refreshTasks();
    const timer = window.setInterval(() => { void refreshTasks(); }, 1_000);
    return () => window.clearInterval(timer);
  }, [refreshTasks]);

  useEffect(() => {
    localStorage.setItem(PRESET_KEY, JSON.stringify({ voice, rate, pitch, volume }));
  }, [voice, rate, pitch, volume]);

  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  const settings = useMemo<SynthesisSettings>(() => ({
    text: activeDocument.text,
    voice,
    rate,
    pitch,
    volume,
  }), [activeDocument.text, voice, rate, pitch, volume]);

  const canPreview = Boolean(activeDocument.text.trim() && voice && action === "idle");
  const canQueue = Boolean(readyDocuments.length && voice && action === "idle");

  const updateActiveDocument = (updates: Partial<Pick<DraftDocument, "title" | "text">>) => {
    setDocuments((current) => current.map((item) => (
      item.id === activeDocument.id ? { ...item, ...updates } : item
    )));
  };

  const addDocument = () => {
    const document = newDraft();
    setDocuments((current) => [...current, document]);
    setActiveDocumentId(document.id);
  };

  const removeDocument = (documentId: string) => {
    const remaining = documents.filter((item) => item.id !== documentId);
    const next = remaining.length ? remaining : [newDraft()];
    setDocuments(next);
    if (documentId === activeDocumentId) setActiveDocumentId(next[0].id);
  };

  const runPreview = async () => {
    setAction("preview");
    setError("");
    setFeedback("");
    try {
      const audio = await createAudio("preview", settings);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPreviewUrl(URL.createObjectURL(audio));
      setFeedback("试听已准备好。声音只保留在当前页面中。");
    } catch (reason) {
      setError(messageFrom(reason));
    } finally {
      setAction("idle");
    }
  };

  const queueDocuments = async () => {
    setAction("synthesize");
    setError("");
    setFeedback("");
    try {
      for (const document of readyDocuments) {
        await createTask(document.title, { ...settings, text: document.text });
      }
      setFeedback(`已创建 ${readyDocuments.length} 个合成任务。`);
      await refreshTasks();
    } catch (reason) {
      setError(messageFrom(reason));
    } finally {
      setAction("idle");
    }
  };

  const importText = async (event: ChangeEvent<HTMLInputElement>) => {
    const selectedFiles = Array.from(event.target.files ?? []);
    if (!selectedFiles.length) return;
    setError("");
    setFeedback("");
    try {
      const imported = await Promise.all(selectedFiles.map(async (file) => {
        if (!/\.(txt|md)$/i.test(file.name)) throw new Error(`${file.name} 不是 TXT 或 MD 文件。`);
        const content = await file.text();
        return { id: draftId(), title: file.name, text: content.slice(0, MAX_TEXT_LENGTH) };
      }));
      setDocuments((current) => (
        current.length === 1 && !current[0].text.trim() ? imported : [...current, ...imported]
      ));
      setActiveDocumentId(imported[0].id);
      setFeedback(imported.length === 1 ? `已导入 ${imported[0].title}` : `已导入 ${imported.length} 个文档。`);
    } catch (reason) {
      setError(reason instanceof Error && /不是 TXT/.test(reason.message)
        ? reason.message
        : "无法读取文件，请确认它是 UTF-8 编码的 TXT 或 MD 文件。");
    } finally {
      event.target.value = "";
    }
  };

  const runTaskAction = async (taskId: string, operation: "cancel" | "retry" | "regenerate" | "delete") => {
    setError("");
    try {
      if (operation === "cancel") await cancelTask(taskId);
      if (operation === "retry") await retryTask(taskId);
      if (operation === "regenerate") await regenerateTask(taskId);
      if (operation === "delete") await deleteTask(taskId);
      setExpandedTasks((current) => {
        const next = { ...current };
        delete next[taskId];
        return next;
      });
      await refreshTasks();
    } catch (reason) {
      setError(messageFrom(reason));
    }
  };

  const toggleTaskDetails = async (taskId: string) => {
    if (expandedTasks[taskId]) {
      setExpandedTasks((current) => {
        const next = { ...current };
        delete next[taskId];
        return next;
      });
      return;
    }
    try {
      const detail = await getTask(taskId);
      setExpandedTasks((current) => ({ ...current, [taskId]: detail }));
    } catch (reason) {
      setError(messageFrom(reason));
    }
  };

  return (
    <div className="app-page">
      <header className="topbar">
        <a className="brand" href="#main-content" aria-label="声笺首页">
          <span className="brand-icon"><AudioLines size={20} aria-hidden="true" /></span>
          <span>声笺</span>
        </a>
        <ServiceStatus ready={serviceReady} />
      </header>

      <main className="main" id="main-content">
        <section className="intro" aria-labelledby="page-title">
          <div>
            <p className="eyebrow">本地文字转语音</p>
            <h1 id="page-title">把文档排成可靠的声音任务。</h1>
          </div>
          <dl className="task-summary" aria-label="当前输入集合">
            <div><dt>文档</dt><dd>{readyDocuments.length ? `${readyDocuments.length} 篇` : "未输入"}</dd></div>
            <div><dt>字数</dt><dd>{totalCharacters.toLocaleString()}</dd></div>
            <div><dt>预计时长</dt><dd>{estimatedSeconds ? `${estimatedSeconds} 秒` : "—"}</dd></div>
            <div><dt>历史任务</dt><dd>{tasks.length}</dd></div>
          </dl>
        </section>

        <div className="workspace">
          <section className="panel editor-panel" aria-labelledby="input-title">
            <header className="panel-head">
              <div className="panel-title">
                <span className="step-number">01</span>
                <div><h2 id="input-title">整理文档</h2><p>粘贴内容，或批量导入 TXT / MD</p></div>
              </div>
              <div className="editor-head-actions">
                <button className="button button-secondary icon-button" type="button" onClick={addDocument} aria-label="新建文档">
                  <Plus size={18} aria-hidden="true" />
                </button>
                <label className="button button-secondary file-button">
                  <Upload size={18} aria-hidden="true" />
                  导入 TXT / MD
                  <input className="sr-only" aria-label="导入 TXT / MD" type="file" multiple accept=".txt,.md,text/plain,text/markdown" onChange={importText} />
                </label>
              </div>
            </header>

            <div className="document-tabs" aria-label="输入集合">
              {documents.map((document) => (
                <div className={document.id === activeDocument.id ? "document-tab active" : "document-tab"} key={document.id}>
                  <button type="button" onClick={() => setActiveDocumentId(document.id)}>{document.title}</button>
                  <button type="button" aria-label={`移除 ${document.title}`} onClick={() => removeDocument(document.id)}><X size={15} /></button>
                </div>
              ))}
            </div>

            <label className="field title-field">
              <span className="field-label">文档标题</span>
              <input value={activeDocument.title} maxLength={200} onChange={(event) => updateActiveDocument({ title: event.target.value })} />
            </label>
            <label className="field-label editor-label" htmlFor="reading-text">朗读文本</label>
            <textarea
              id="reading-text"
              className="text-editor"
              value={activeDocument.text}
              maxLength={MAX_TEXT_LENGTH}
              placeholder="在这里粘贴需要朗读的文字……"
              onChange={(event) => updateActiveDocument({ text: event.target.value })}
            />
            <footer className="editor-footer">
              <span>{activeDocument.text.length.toLocaleString()} / {MAX_TEXT_LENGTH.toLocaleString()} 字</span>
              <span>文件解析和任务记录保存在本机</span>
            </footer>
          </section>

          <aside className="panel settings-panel" aria-labelledby="voice-title">
            <header className="panel-head panel-head-simple">
              <div className="panel-title">
                <span className="step-number">02</span>
                <div><h2 id="voice-title">设置语音预设</h2><p>会自动保存最近一次设置</p></div>
              </div>
            </header>

            <div className="voice-controls">
              <label className="field">
                <span className="field-label">音色</span>
                <span className="select-shell">
                  <select value={voice} onChange={(event) => setVoice(event.target.value)} disabled={voicesLoading || voices.length === 0}>
                    {voicesLoading && <option value="">正在加载中文音色…</option>}
                    {!voicesLoading && voices.length === 0 && <option value="">暂无可用音色</option>}
                    {voices.map((item) => <option value={item.short_name} key={item.short_name}>{voiceLabel(item)}</option>)}
                  </select>
                  {voicesLoading ? <LoaderCircle className="spin" size={17} /> : <ChevronDown size={17} />}
                </span>
              </label>

              {voicesError && (
                <div className="message message-error voice-error" role="alert">
                  <span>{voicesError}</span>
                  <button className="inline-retry" type="button" onClick={() => void loadVoices()}>重新加载音色</button>
                </div>
              )}

              <RangeField label="语速" value={rate} unit="%" min={-50} max={50} onChange={setRate} />
              <button className="disclosure" onClick={() => setAdvancedOpen(!advancedOpen)} aria-expanded={advancedOpen}>
                <SlidersHorizontal size={17} aria-hidden="true" />更多声音设置
                <ChevronDown className={advancedOpen ? "rotate" : ""} size={17} aria-hidden="true" />
              </button>
              {advancedOpen && (
                <div className="advanced-settings">
                  <RangeField label="音调" value={pitch} unit="Hz" min={-50} max={50} onChange={setPitch} />
                  <RangeField label="音量" value={volume} unit="%" min={-50} max={50} onChange={setVolume} />
                </div>
              )}
              <p className="privacy-note">合成时文本会发送至微软在线朗读服务；任务记录和音频保存在本机。</p>
            </div>

            {error && <div className="message message-error" role="alert">{error}</div>}
            {feedback && <div className="message message-success" role="status"><Check size={17} />{feedback}</div>}
            {previewUrl && <audio className="audio-preview" aria-label="试听音频" controls src={previewUrl} />}

            <div className="actions">
              <button className="button button-secondary" disabled={!canPreview} onClick={() => void runPreview()}>
                {action === "preview" ? <LoaderCircle className="spin" size={18} /> : <Play size={18} />}
                {action === "preview" ? "正在准备" : "试听当前文档"}
              </button>
              <button className="button button-primary" disabled={!canQueue} onClick={() => void queueDocuments()} aria-busy={action === "synthesize"}>
                {action === "synthesize" ? <LoaderCircle className="spin" size={18} /> : <FileAudio size={18} />}
                {action === "synthesize" ? "正在创建" : readyDocuments.length > 1 ? `生成 ${readyDocuments.length} 个任务` : "生成 MP3"}
              </button>
            </div>
            <p className="output-note"><Volume2 size={16} />每个朗读段保存为独立 MP3，可单独下载</p>
          </aside>
        </div>

        <TaskHistory
          tasks={tasks}
          error={historyError}
          expandedTasks={expandedTasks}
          onRefresh={refreshTasks}
          onToggle={toggleTaskDetails}
          onAction={runTaskAction}
        />
      </main>
    </div>
  );
}

function TaskHistory({
  tasks,
  error,
  expandedTasks,
  onRefresh,
  onToggle,
  onAction,
}: {
  tasks: TaskSummary[];
  error: string;
  expandedTasks: Record<string, TaskDetail>;
  onRefresh: () => Promise<void>;
  onToggle: (taskId: string) => Promise<void>;
  onAction: (taskId: string, operation: "cancel" | "retry" | "regenerate" | "delete") => Promise<void>;
}) {
  return (
    <section className="panel history-panel" aria-labelledby="history-title">
      <header className="panel-head">
        <div className="panel-title">
          <span className="step-number">03</span>
          <div><h2 id="history-title">合成任务</h2><p>按顺序生成，可取消和续跑</p></div>
        </div>
        <button className="button button-secondary" type="button" onClick={() => void onRefresh()}><RotateCcw size={17} />刷新</button>
      </header>
      {error && <div className="message message-error history-message" role="alert">{error}</div>}
      {!tasks.length && !error && <div className="empty-history"><ListMusic size={24} /><p>还没有合成任务。</p></div>}
      <div className="task-list">
        {tasks.map((task) => {
          const active = task.status === "queued" || task.status === "running";
          const detail = expandedTasks[task.id];
          return (
            <article className="task-card" key={task.id}>
              <div className="task-card-head">
                <div><h3>{task.title}</h3><p>{task.completed_segments} / {task.total_segments} 个朗读段</p></div>
                <span className={`status-pill status-${task.status}`}>{statusLabel(task.status)}</span>
              </div>
              <progress max="100" value={task.progress} aria-label={`${task.title}进度`}>{task.progress}%</progress>
              <div className="task-meta"><span>{task.progress}% · {remainingLabel(task)}</span><time>{formatTime(task.updated_at)}</time></div>
              {task.error && <p className="task-error">{task.error}</p>}
              <div className="task-actions">
                <button type="button" onClick={() => void onToggle(task.id)}>{detail ? "收起朗读段" : "查看朗读段"}</button>
                {active && <button type="button" onClick={() => void onAction(task.id, "cancel")}>取消</button>}
                {(task.status === "failed" || task.status === "cancelled") && (
                  <button type="button" onClick={() => void onAction(task.id, "retry")}><RotateCcw size={15} />重试</button>
                )}
                {task.status === "completed" && (
                  <button type="button" onClick={() => void onAction(task.id, "regenerate")}><RotateCcw size={15} />重新生成</button>
                )}
                {!active && <button type="button" className="danger-action" onClick={() => void onAction(task.id, "delete")}><Trash2 size={15} />删除</button>}
              </div>
              {detail && (
                <ol className="segment-list">
                  {detail.segments.map((segment) => (
                    <li key={segment.position}>
                      <span><strong>{String(segment.position).padStart(2, "0")}</strong>{segment.text}</span>
                      {segment.audio_ready ? (
                        <a href={segmentAudioUrl(task.id, segment.position)} download><Download size={15} />下载</a>
                      ) : <small>{statusLabel(segment.status)}</small>}
                    </li>
                  ))}
                </ol>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}

function ServiceStatus({ ready }: { ready: boolean | null }) {
  const label = ready === null ? "正在连接本地服务" : ready ? "本地服务已连接" : "本地服务未连接";
  return <div className="service-status" data-ready={ready === true} role="status"><span aria-hidden="true" />{label}</div>;
}

function RangeField({ label, value, unit, min, max, onChange }: { label: string; value: number; unit: string; min: number; max: number; onChange: (value: number) => void }) {
  return (
    <label className="field range-field">
      <span className="field-label field-label-split"><span>{label}</span><output>{value > 0 ? "+" : ""}{value}{unit}</output></span>
      <input aria-label={label} type="range" min={min} max={max} value={value} onChange={(event) => onChange(Number(event.target.value))} />
      <span className="range-hints"><span>较低</span><span>默认</span><span>较高</span></span>
    </label>
  );
}

function voiceLabel(voice: Voice): string {
  const gender = voice.gender === "Female" ? "女声" : voice.gender === "Male" ? "男声" : "";
  const status = voice.status === "GA" ? "" : ` · ${voice.status}`;
  const name = CHINESE_VOICE_NAMES[voice.short_name] ?? voice.friendly_name;
  return `${name}${voice.locale ? ` · ${voice.locale}` : ""}${gender ? ` · ${gender}` : ""}${status}`;
}

function statusLabel(status: TaskStatus): string {
  return { queued: "等待中", running: "生成中", completed: "已完成", failed: "失败", cancelled: "已取消" }[status];
}

function messageFrom(reason: unknown): string {
  return reason instanceof Error ? reason.message : "操作失败，请稍后重试。";
}

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("zh-CN", { hour12: false });
}

function remainingLabel(task: TaskSummary): string {
  if (task.status === "queued") return "等待前序任务";
  if (task.status !== "running" || task.progress <= 0) return statusLabel(task.status);
  const started = new Date(task.created_at).getTime();
  const elapsedSeconds = Math.max(1, (Date.now() - started) / 1_000);
  const remainingSeconds = Math.max(1, Math.round(elapsedSeconds * (100 - task.progress) / task.progress));
  return `约剩 ${remainingSeconds} 秒`;
}

function draftId(): string {
  return `draft-${nextDraftId++}`;
}

function newDraft(): DraftDocument {
  return { id: draftId(), title: "新建文档", text: "" };
}

function loadPreset(): Preset {
  try {
    const saved = JSON.parse(localStorage.getItem(PRESET_KEY) ?? "{}") as Partial<Preset>;
    return {
      voice: typeof saved.voice === "string" ? saved.voice : "",
      rate: typeof saved.rate === "number" ? saved.rate : -4,
      pitch: typeof saved.pitch === "number" ? saved.pitch : 0,
      volume: typeof saved.volume === "number" ? saved.volume : 0,
    };
  } catch {
    return { voice: "", rate: -4, pitch: 0, volume: 0 };
  }
}
