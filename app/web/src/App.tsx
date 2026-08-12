import { ChangeEvent, useCallback, useEffect, useMemo, useState } from "react";
import {
  AudioLines,
  Check,
  ChevronDown,
  FileAudio,
  LoaderCircle,
  Play,
  SlidersHorizontal,
  Upload,
  Volume2,
} from "lucide-react";

import { checkHealth, createAudio, getVoices, type SynthesisSettings, type Voice } from "./api";

type Action = "idle" | "preview" | "synthesize";

const MAX_TEXT_LENGTH = 20_000;
const CHINESE_VOICE_NAMES: Record<string, string> = {
  "zh-CN-XiaoxiaoNeural": "晓晓",
  "zh-CN-XiaoyiNeural": "晓伊",
  "zh-CN-YunjianNeural": "云健",
  "zh-CN-YunxiNeural": "云希",
  "zh-CN-YunxiaNeural": "云夏",
  "zh-CN-YunyangNeural": "云扬",
};

export default function App() {
  const [text, setText] = useState("");
  const [voices, setVoices] = useState<Voice[]>([]);
  const [voice, setVoice] = useState("");
  const [rate, setRate] = useState(-4);
  const [pitch, setPitch] = useState(0);
  const [volume, setVolume] = useState(0);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [serviceReady, setServiceReady] = useState<boolean | null>(null);
  const [voicesLoading, setVoicesLoading] = useState(true);
  const [voicesError, setVoicesError] = useState("");
  const [action, setAction] = useState<Action>("idle");
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [previewUrl, setPreviewUrl] = useState("");

  const loadVoices = useCallback(async () => {
    setVoicesLoading(true);
    setVoicesError("");
    try {
      const available = await getVoices();
      setVoices(available);
      const preferred = available.find((item) => item.short_name === "zh-CN-XiaoxiaoNeural");
      setVoice((preferred ?? available[0])?.short_name ?? "");
    } catch (reason) {
      setVoices([]);
      setVoice("");
      setVoicesError(messageFrom(reason));
    } finally {
      setVoicesLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void checkHealth().then((ready) => {
      if (active) setServiceReady(ready);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    void loadVoices();
  }, [loadVoices]);

  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  const settings = useMemo<SynthesisSettings>(() => ({
    text,
    voice,
    rate,
    pitch,
    volume,
  }), [text, voice, rate, pitch, volume]);

  const canSubmit = Boolean(text.trim() && voice && action === "idle");
  const estimatedSeconds = text.trim() ? Math.max(1, Math.ceil(text.length / 6)) : 0;

  const runAudioAction = async (mode: Exclude<Action, "idle">) => {
    setAction(mode);
    setError("");
    setFeedback("");
    try {
      const audio = await createAudio(mode, settings);
      if (mode === "preview") {
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        setPreviewUrl(URL.createObjectURL(audio));
        setFeedback("试听已准备好。声音只保留在当前页面中。");
      } else {
        downloadBlob(audio, "声笺-朗读.mp3");
        setFeedback("MP3 已生成并开始下载。");
      }
    } catch (reason) {
      setError(messageFrom(reason));
    } finally {
      setAction("idle");
    }
  };

  const importText = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setError("");
    setFeedback("");
    try {
      const content = await file.text();
      setText(content.slice(0, MAX_TEXT_LENGTH));
      if (content.length > MAX_TEXT_LENGTH) {
        setFeedback(`文件超过 ${MAX_TEXT_LENGTH.toLocaleString()} 字，已保留前 ${MAX_TEXT_LENGTH.toLocaleString()} 字。`);
      } else {
        setFeedback(`已导入 ${file.name}`);
      }
    } catch {
      setError("无法读取这个文件，请改用 UTF-8 编码的 TXT 或 MD 文件。");
    } finally {
      event.target.value = "";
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
            <h1 id="page-title">把文字变成清晰的声音。</h1>
          </div>
          <dl className="task-summary" aria-label="当前任务状态">
            <div><dt>文档</dt><dd>{text.trim() ? "1 篇" : "未输入"}</dd></div>
            <div><dt>字数</dt><dd>{text.length.toLocaleString()}</dd></div>
            <div><dt>预计时长</dt><dd>{estimatedSeconds ? `${estimatedSeconds} 秒` : "—"}</dd></div>
            <div><dt>输出</dt><dd>MP3</dd></div>
          </dl>
        </section>

        <div className="workspace">
          <section className="panel editor-panel" aria-labelledby="input-title">
            <header className="panel-head">
              <div className="panel-title">
                <span className="step-number">01</span>
                <div><h2 id="input-title">输入文字</h2><p>粘贴内容，或导入文字文件</p></div>
              </div>
              <label className="button button-secondary file-button">
                <Upload size={18} aria-hidden="true" />
                导入 TXT / MD
                <input className="sr-only" type="file" accept=".txt,.md,text/plain,text/markdown" onChange={importText} />
              </label>
            </header>
            <label className="field-label editor-label" htmlFor="reading-text">朗读文本</label>
            <textarea
              id="reading-text"
              className="text-editor"
              value={text}
              maxLength={MAX_TEXT_LENGTH}
              placeholder="在这里粘贴需要朗读的文字……"
              onChange={(event) => setText(event.target.value)}
            />
            <footer className="editor-footer">
              <span>{text.length.toLocaleString()} / {MAX_TEXT_LENGTH.toLocaleString()} 字</span>
              <span>文件解析和编辑在本机完成</span>
            </footer>
          </section>

          <aside className="panel settings-panel" aria-labelledby="voice-title">
            <header className="panel-head panel-head-simple">
              <div className="panel-title">
                <span className="step-number">02</span>
                <div><h2 id="voice-title">选择声音</h2><p>先试听，再生成</p></div>
              </div>
            </header>

            <div className="voice-controls">
              <label className="field">
                <span className="field-label">音色</span>
                <span className="select-shell">
                  <select value={voice} onChange={(event) => setVoice(event.target.value)} disabled={voicesLoading || voices.length === 0}>
                    {voicesLoading && <option value="">正在加载中文音色…</option>}
                    {!voicesLoading && voices.length === 0 && <option value="">暂无可用音色</option>}
                    {voices.map((item) => (
                      <option value={item.short_name} key={item.short_name}>
                        {voiceLabel(item)}
                      </option>
                    ))}
                  </select>
                  {voicesLoading ? <LoaderCircle className="spin" size={17} /> : <ChevronDown size={17} />}
                </span>
              </label>

              {voicesError && (
                <div className="message message-error voice-error" role="alert">
                  <span>{voicesError}</span>
                  <button className="inline-retry" type="button" onClick={() => void loadVoices()}>
                    重新加载音色
                  </button>
                </div>
              )}

              <RangeField label="语速" value={rate} unit="%" min={-50} max={50} onChange={setRate} />

              <button className="disclosure" onClick={() => setAdvancedOpen(!advancedOpen)} aria-expanded={advancedOpen}>
                <SlidersHorizontal size={17} aria-hidden="true" />
                更多声音设置
                <ChevronDown className={advancedOpen ? "rotate" : ""} size={17} aria-hidden="true" />
              </button>

              {advancedOpen && (
                <div className="advanced-settings">
                  <RangeField label="音调" value={pitch} unit="Hz" min={-50} max={50} onChange={setPitch} />
                  <RangeField label="音量" value={volume} unit="%" min={-50} max={50} onChange={setVolume} />
                </div>
              )}

              <p className="privacy-note">合成时文本会发送至微软在线朗读服务；生成的音频由本机下载。</p>
            </div>

            {error && <div className="message message-error" role="alert">{error}</div>}
            {feedback && <div className="message message-success" role="status"><Check size={17} />{feedback}</div>}
            {previewUrl && <audio className="audio-preview" aria-label="试听音频" controls src={previewUrl} />}

            <div className="actions">
              <button className="button button-secondary" disabled={!canSubmit} onClick={() => void runAudioAction("preview")}>
                {action === "preview" ? <LoaderCircle className="spin" size={18} /> : <Play size={18} />}
                {action === "preview" ? "正在准备" : "试听声音"}
              </button>
              <button className="button button-primary" disabled={!canSubmit} onClick={() => void runAudioAction("synthesize")} aria-busy={action === "synthesize"}>
                {action === "synthesize" ? <LoaderCircle className="spin" size={18} /> : <FileAudio size={18} />}
                {action === "synthesize" ? "正在生成" : "生成 MP3"}
              </button>
            </div>
            <p className="output-note"><Volume2 size={16} />原生输出：24 kHz · 48 kbps · 单声道 MP3</p>
          </aside>
        </div>
      </main>
    </div>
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

function messageFrom(reason: unknown): string {
  return reason instanceof Error ? reason.message : "操作失败，请稍后重试。";
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}
