import { Download, ListMusic, RotateCcw, Trash2 } from "lucide-react";

import { fullAudioUrl, segmentAudioUrl, type TaskDetail, type TaskStatus, type TaskSummary } from "./api";
import type { TaskOperation } from "./useTaskHistory";

export function TaskHistory({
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
  onAction: (taskId: string, operation: TaskOperation) => Promise<void>;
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
        {tasks.map((task) => <TaskCard key={task.id} task={task} detail={expandedTasks[task.id]} onToggle={onToggle} onAction={onAction} />)}
      </div>
    </section>
  );
}

function TaskCard({
  task,
  detail,
  onToggle,
  onAction,
}: {
  task: TaskSummary;
  detail?: TaskDetail;
  onToggle: (taskId: string) => Promise<void>;
  onAction: (taskId: string, operation: TaskOperation) => Promise<void>;
}) {
  const active = task.status === "queued" || task.status === "running";
  return (
    <article className="task-card">
      <div className="task-card-head">
        <div><h3>{task.title}</h3><p>{task.completed_segments} / {task.total_segments} 个朗读段</p></div>
        <span className={`status-pill status-${task.status}`}>{statusLabel(task.status)}</span>
      </div>
      <progress max="100" value={task.progress} aria-label={`${task.title}进度`}>{task.progress}%</progress>
      <div className="task-meta"><span>{task.progress}% · {remainingLabel(task)}</span><time>{formatTime(task.updated_at)}</time></div>
      {task.error && <p className="task-error">{task.error}</p>}
      {task.merge_error && <p className="task-error">{task.merge_error}</p>}
      {task.merge_status === "ready" && (
        <div className="full-audio-ready">
          <span>完整音频已就绪</span>
          <a className="button button-primary" href={fullAudioUrl(task.id)} download>
            <Download size={16} />下载完整 MP3
          </a>
        </div>
      )}
      <div className="task-actions">
        <button type="button" onClick={() => void onToggle(task.id)}>{detail ? "收起朗读段" : "查看朗读段"}</button>
        {active && <button type="button" onClick={() => void onAction(task.id, "cancel")}>取消</button>}
        {(task.status === "failed" || task.status === "cancelled") && (
          <button type="button" onClick={() => void onAction(task.id, "retry")}><RotateCcw size={15} />重试</button>
        )}
        {task.status === "completed" && (
          <button type="button" onClick={() => void onAction(task.id, "regenerate")}><RotateCcw size={15} />重新生成</button>
        )}
        {task.status === "completed" && task.merge_status === "failed" && (
          <button type="button" onClick={() => void onAction(task.id, "merge")}><RotateCcw size={15} />重新合并</button>
        )}
        {task.status === "completed" && task.merge_status === "pending" && (
          <button type="button" onClick={() => void onAction(task.id, "merge")}><Download size={15} />生成完整 MP3</button>
        )}
        {!active && task.merge_status !== "merging" && <button type="button" className="danger-action" onClick={() => void onAction(task.id, "delete")}><Trash2 size={15} />删除</button>}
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
}

function statusLabel(status: TaskStatus): string {
  return { queued: "等待中", running: "生成中", completed: "已完成", failed: "失败", cancelled: "已取消" }[status];
}

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("zh-CN", { hour12: false });
}

function remainingLabel(task: TaskSummary): string {
  if (task.status === "queued") return "等待前序任务";
  if (task.merge_status === "merging") return "正在合并完整音频";
  if (task.merge_status === "ready") return "完整音频已就绪";
  if (task.merge_status === "failed") return "朗读段已保留";
  if (task.status !== "running" || task.progress <= 0) return statusLabel(task.status);
  const started = new Date(task.created_at).getTime();
  const elapsedSeconds = Math.max(1, (Date.now() - started) / 1_000);
  const remainingSeconds = Math.max(1, Math.round(elapsedSeconds * (100 - task.progress) / task.progress));
  return `约剩 ${remainingSeconds} 秒`;
}
