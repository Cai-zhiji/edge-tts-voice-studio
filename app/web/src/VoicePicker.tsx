import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, LoaderCircle } from "lucide-react";

import type { Voice } from "./api";

const CHINESE_VOICE_NAMES: Record<string, string> = {
  "zh-CN-XiaoxiaoNeural": "晓晓",
  "zh-CN-XiaoyiNeural": "晓伊",
  "zh-CN-YunjianNeural": "云健",
  "zh-CN-YunxiNeural": "云希",
  "zh-CN-YunxiaNeural": "云夏",
  "zh-CN-YunyangNeural": "云扬",
};

const VOICE_TONES: Record<string, string> = {
  "zh-CN-XiaoxiaoNeural": "自然、清晰",
  "zh-CN-XiaoyiNeural": "温暖、亲和",
  "zh-CN-YunjianNeural": "坚定、有力",
  "zh-CN-YunxiNeural": "沉稳、叙事",
  "zh-CN-YunxiaNeural": "轻快、年轻",
  "zh-CN-YunyangNeural": "专业、稳重",
};

export function VoicePicker({
  voices,
  value,
  loading,
  onChange,
}: {
  voices: Voice[];
  value: string;
  loading: boolean;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const selected = voices.find((item) => item.short_name === value);
  const disabled = loading || voices.length === 0;

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  return (
    <div className="field voice-field" ref={rootRef}>
      <span className="field-label">音色</span>
      <button
        className="voice-picker-trigger"
        type="button"
        aria-label="音色"
        aria-haspopup="listbox"
        aria-expanded={open}
        data-value={value}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
      >
        {loading ? (
          <><span className="voice-avatar"><LoaderCircle className="spin" size={15} /></span><span className="voice-current"><strong>正在加载中文音色</strong><small>请稍候</small></span></>
        ) : selected ? (
          <><span className="voice-avatar">{voiceAvatar(selected)}</span><span className="voice-current"><strong>{voiceName(selected)}</strong><small>{voiceMeta(selected)}</small></span><span className="voice-tone">{voiceTone(selected)}</span></>
        ) : (
          <><span className="voice-avatar">—</span><span className="voice-current"><strong>暂无可用音色</strong><small>请重新加载</small></span></>
        )}
        <ChevronDown className={open ? "rotate" : ""} size={16} aria-hidden="true" />
      </button>

      {open && (
        <div className="voice-picker-menu" role="listbox" aria-label="中文音色">
          <header><strong>常用中文音色</strong><small>{voices.length} 个可选</small></header>
          <div className="voice-option-list">
            {voices.map((item) => {
              const active = item.short_name === value;
              return (
                <button
                  key={item.short_name}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onClick={() => {
                    onChange(item.short_name);
                    setOpen(false);
                  }}
                >
                  <span className="voice-avatar">{voiceAvatar(item)}</span>
                  <span><strong>{voiceName(item)}</strong><small>{voiceMeta(item)}</small></span>
                  <em>{voiceTone(item)}</em>
                  {active && <Check size={15} aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function voiceName(voice: Voice): string {
  return CHINESE_VOICE_NAMES[voice.short_name] ?? voice.friendly_name;
}

function voiceMeta(voice: Voice): string {
  const gender = voice.gender === "Female" ? "女声" : voice.gender === "Male" ? "男声" : "中性";
  const locale = voice.locale === "zh-CN" ? "普通话" : voice.locale;
  return `${locale} · ${gender}${voice.status === "GA" ? "" : ` · ${voice.status}`}`;
}

function voiceTone(voice: Voice): string {
  return VOICE_TONES[voice.short_name] ?? "自然、清晰";
}

function voiceAvatar(voice: Voice): string {
  const name = voiceName(voice);
  if (name === "晓伊") return "伊";
  return name.slice(0, 1);
}
