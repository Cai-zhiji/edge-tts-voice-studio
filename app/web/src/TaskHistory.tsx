import { type ReactNode } from "react";
import { Download, FileAudio, ListMusic, RotateCcw, Trash2 } from "lucide-react";

import { fullAudioUrl, segmentAudioUrl, type TaskDetail, type TaskStatus, type TaskSummary } from "./api";
import type { TaskOperation } from "./useTaskHistory";

export function TaskHistory({
  tasks,
  error,
  expandedTasks,
  onRefresh,
  onToggle,
  onAction,
  title = "合成任务",
  subtitle = "按顺序生成，可取消和续跑",
  emptyLabel = "还没有合成任务。",
  headerActions,
  selectedTaskIds = [],
  onSelectionChange,
  confirmDelete = false,
  compact = false,
  selectionEnabled = false,
}: {
  tasks: TaskSummary[];
  error: string;
  expandedTasks: Record<string, TaskDetail>;
  onRefresh: () => Promise<void>;
  onToggle: (taskId: string) => Promise<void>;
  onAction: (taskId: string, operation: TaskOperation) => Promise<void>;
  title?: string;
  subtitle?: string;
  emptyLabel?: string;
  headerActions?: ReactNode;
  selectedTaskIds?: string[];
  onSelectionChange?: (taskId: string, selected: boolean) => void;
  confirmDelete?: boolean;
  compact?: boolean;
  selectionEnabled?: boolean;
}) {
  return (
    <section className={`panel history-panel${compact ? " task-history-compact" : ""}`} aria-labelledby="history-title">
      <header className="panel-head">
        <div className="panel-title">
          <span className="step-number">03</span>
          <div><h2 id="history-title">{title}</h2><p>{subtitle}</p></div>
        </div>
        <div className="panel-actions">
          {headerActions}
          <button className="button button-secondary" type="button" onClick={() => void onRefresh()}><RotateCcw size={17} />刷新</button>
        </div>
      </header>
      {error && <div className="message message-error history-message" role="alert">{error}</div>}
      {!tasks.length && !error && <div className="empty-history"><ListMusic size={24} /><p>{emptyLabel}</p></div>}
      {compact && tasks.length > 0 && <div className="compact-task-columns" aria-hidden="true"><span /><span>文件名</span><span>状态</span><span>生成时间</span><span>操作</span></div>}
      <div className={`task-list${compact ? " task-list-compact" : ""}`}>
        {tasks.map((task) => (
          <TaskCard
            key={task.id}
            task={task}
            detail={expandedTasks[task.id]}
            selected={selectedTaskIds.includes(task.id)}
            onSelectionChange={onSelectionChange}
            onToggle={onToggle}
            onAction={onAction}
            confirmDelete={confirmDelete}
            compact={compact}
            selectionEnabled={selectionEnabled}
          />
        ))}
      </div>
    </section>
  );
}

function TaskCard({
  task,
  detail,
  selected,
  onSelectionChange,
  onToggle,
  onAction,
  confirmDelete,
  compact,
  selectionEnabled,
}: {
  task: TaskSummary;
  detail?: TaskDetail;
  selected: boolean;
  onSelectionChange?: (taskId: string, selected: boolean) => void;
  onToggle: (taskId: string) => Promise<void>;
  onAction: (taskId: string, operation: TaskOperation) => Promise<void>;
  confirmDelete: boolean;
  compact: boolean;
  selectionEnabled: boolean;
}) {
  const active = task.status === "queued" || task.status === "running";
  const selectable = (task.status === "completed" && task.merge_status === "ready") || (
    selectionEnabled && !active && task.merge_status !== "merging"
  );
  const remove = () => {
    if (confirmDelete && !window.confirm(`永久删除“${task.title}”及其本地音频？此操作不可恢复。`)) return;
    void onAction(task.id, "delete");
  };
  const issues = <TaskIssues task={task} />;
  const actions = (
    <TaskActions
      task={task}
      detail={detail}
      active={active}
      compact={compact}
      onToggle={onToggle}
      onAction={onAction}
      onRemove={remove}
    />
  );
  if (compact) {
    return (
      <article className={`task-card compact-task-card${selected ? " task-card-selected" : ""}`}>
        <div className="compact-task-row">
          {selectable && onSelectionChange ? (
            <input type="checkbox" aria-label={`选择 ${task.title}`} checked={selected} onChange={(event) => onSelectionChange(task.id, event.target.checked)} />
          ) : <span />}
          <div className="compact-task-file"><span><FileAudio size={16} /></span><div><h3>{task.title}</h3><p>{task.completed_segments} / {task.total_segments} 个朗读段 · {remainingLabel(task)}</p></div></div>
          <span className={`status-pill status-${task.status}`}>{statusLabel(task.status)}</span>
          <time>{formatTime(task.updated_at)}</time>
          {actions}
        </div>
        {issues}
        {detail && <SegmentList taskId={task.id} detail={detail} />}
      </article>
    );
  }
  return (
    <article className={`task-card${selected ? " task-card-selected" : ""}`}>
      <div className="task-card-head">
        <div className="task-title-group">
          {selectable && onSelectionChange && (
            <input
              type="checkbox"
              aria-label={`选择 ${task.title}`}
              checked={selected}
              onChange={(event) => onSelectionChange(task.id, event.target.checked)}
            />
          )}
          <div><h3>{task.title}</h3><p>{task.completed_segments} / {task.total_segments} 个朗读段</p></div>
        </div>
        <span className={`status-pill status-${task.status}`}>{statusLabel(task.status)}</span>
      </div>
      <progress max="100" value={task.progress} aria-label={`${task.title}进度`}>{task.progress}%</progress>
      <div className="task-meta"><span>{task.progress}% · {remainingLabel(task)}</span><time>{formatTime(task.updated_at)}</time></div>
      {issues}
      {task.merge_status === "ready" && (
        <div className="full-audio-ready">
          <span>完整音频已就绪</span>
          <a className="button button-primary" href={fullAudioUrl(task.id)} download>
            <Download size={16} />下载完整 MP3
          </a>
        </div>
      )}
      {actions}
      {detail && <SegmentList taskId={task.id} detail={detail} />}
    </article>
  );
}

function TaskIssues({ task }: { task: TaskSummary }) {
  return <>
    {task.error && <p className="task-error">{task.error}</p>}
    {task.merge_error && <p className="task-error">{task.merge_error}</p>}
  </>;
}

function TaskActions({
  task,
  detail,
  active,
  compact,
  onToggle,
  onAction,
  onRemove,
}: {
  task: TaskSummary;
  detail?: TaskDetail;
  active: boolean;
  compact: boolean;
  onToggle: (taskId: string) => Promise<void>;
  onAction: (taskId: string, operation: TaskOperation) => Promise<void>;
  onRemove: () => void;
}) {
  const iconSize = compact ? 14 : 15;
  return (
    <div className={compact ? "compact-task-actions" : "task-actions"}>
      {compact && task.merge_status === "ready" && (
        <a href={fullAudioUrl(task.id)} download aria-label={`下载 ${task.title}`}><Download size={15} /></a>
      )}
      <button type="button" onClick={() => void onToggle(task.id)}>{detail ? "收起朗读段" : "查看朗读段"}</button>
      {active && <button type="button" onClick={() => void onAction(task.id, "cancel")}>取消</button>}
      {(task.status === "failed" || task.status === "cancelled") && (
        <button type="button" onClick={() => void onAction(task.id, "retry")}><RotateCcw size={iconSize} />重试</button>
      )}
      {task.status === "completed" && (
        <button type="button" onClick={() => void onAction(task.id, "regenerate")}><RotateCcw size={iconSize} />重新生成</button>
      )}
      {task.status === "completed" && task.merge_status === "failed" && (
        <button type="button" onClick={() => void onAction(task.id, "merge")}><RotateCcw size={iconSize} />重新合并</button>
      )}
      {task.status === "completed" && task.merge_status === "pending" && (
        <button type="button" onClick={() => void onAction(task.id, "merge")}><Download size={iconSize} />生成完整 MP3</button>
      )}
      {!active && task.merge_status !== "merging" && (
        <button type="button" className="danger-action" onClick={onRemove}><Trash2 size={iconSize} />删除</button>
      )}
    </div>
  );
}

function SegmentList({ taskId, detail }: { taskId: string; detail: TaskDetail }) {
  return (
    <ol className="segment-list">
      {detail.segments.map((segment) => (
        <li key={segment.position}>
          <span><strong>{String(segment.position).padStart(2, "0")}</strong>{segment.text}</span>
          {segment.audio_ready ? (
            <a href={segmentAudioUrl(taskId, segment.position)} download><Download size={15} />下载</a>
          ) : <small>{statusLabel(segment.status)}</small>}
        </li>
      ))}
    </ol>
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
