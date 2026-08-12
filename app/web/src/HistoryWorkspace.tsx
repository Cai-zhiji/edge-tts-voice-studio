import { useEffect, useMemo, useState } from "react";
import { ArrowDown, ArrowDownAZ, ArrowUp, Check, Download, LoaderCircle, Merge } from "lucide-react";

import { downloadBatch, mergeOutputs } from "./api";
import { saveArtifact } from "./downloads";
import { messageFrom } from "./errors";
import { TaskHistory } from "./TaskHistory";
import { useTaskHistory } from "./useTaskHistory";

type OutputAction = "idle" | "download" | "merge";

const filenameCollator = new Intl.Collator("zh-CN", {
  numeric: true,
  sensitivity: "base",
});

export function HistoryWorkspace() {
  const history = useTaskHistory({ archived: true });
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [title, setTitle] = useState("合并音频");
  const [action, setAction] = useState<OutputAction>("idle");
  const [error, setError] = useState("");
  const [feedback, setFeedback] = useState("");

  const availableIds = useMemo(() => new Set(history.tasks.map((task) => task.id)), [history.tasks]);
  const readyIds = history.tasks
    .filter((task) => task.status === "completed" && task.merge_status === "ready")
    .slice(0, 50)
    .map((task) => task.id);
  useEffect(() => {
    setSelectedIds((current) => current.filter((taskId) => availableIds.has(taskId)));
  }, [availableIds]);

  const selectedTasks = selectedIds.flatMap((taskId) => {
    const task = history.tasks.find((item) => item.id === taskId);
    return task ? [task] : [];
  });

  const select = (taskId: string, selected: boolean) => {
    setSelectedIds((current) => selected
      ? current.includes(taskId) || current.length >= 50 ? current : [...current, taskId]
      : current.filter((item) => item !== taskId));
  };

  const move = (index: number, offset: -1 | 1) => {
    setSelectedIds((current) => {
      const target = index + offset;
      if (target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
  };

  const sortByFilename = () => {
    const titleById = new Map(history.tasks.map((task) => [task.id, task.title]));
    setSelectedIds((current) => [...current].sort((firstId, secondId) => (
      filenameCollator.compare(titleById.get(firstId) ?? "", titleById.get(secondId) ?? "")
    )));
  };

  const runOutputAction = async (nextAction: Exclude<OutputAction, "idle">) => {
    setAction(nextAction);
    setError("");
    setFeedback("");
    try {
      const artifact = nextAction === "download"
        ? await downloadBatch(selectedIds)
        : await mergeOutputs(selectedIds, title);
      saveArtifact(artifact);
      setFeedback(nextAction === "download" ? "批量下载已准备好。" : "合并音频已准备好。原始音频保持不变。");
    } catch (reason) {
      setError(messageFrom(reason));
    } finally {
      setAction("idle");
    }
  };

  return (
    <div className="history-workspace">
      <TaskHistory
        title="历史任务"
        subtitle="归档的完整音频，可继续下载和处理"
        emptyLabel="还没有历史任务。"
        tasks={history.tasks}
        error={history.error}
        expandedTasks={history.expandedTasks}
        onRefresh={history.refresh}
        onToggle={history.toggle}
        onAction={history.runAction}
        headerActions={readyIds.length ? (
          <button
            className="button button-secondary"
            type="button"
            onClick={() => setSelectedIds(selectedIds.length === readyIds.length ? [] : readyIds)}
          >
            {selectedIds.length === readyIds.length ? "取消全选" : "全选可用音频"}
          </button>
        ) : undefined}
        selectedTaskIds={selectedIds}
        onSelectionChange={select}
        confirmDelete
      />
      <aside className="panel output-panel" aria-labelledby="output-panel-title">
        <header className="panel-head">
          <div className="panel-title">
            <span className="step-number">04</span>
            <div><h2 id="output-panel-title">音频处理</h2><p>批量交付，或按顺序合并</p></div>
          </div>
        </header>
        <div className="output-panel-body">
          <div className="output-selection-toolbar">
            <p className="selection-count">已选择 <strong>{selectedIds.length}</strong> 条完整音频</p>
            <button
              className="sort-button"
              type="button"
              aria-label="按文件名排序"
              disabled={selectedIds.length < 2}
              onClick={sortByFilename}
            >
              <ArrowDownAZ size={16} />文件名排序
            </button>
          </div>
          {!selectedTasks.length ? (
            <p className="output-empty">从左侧选择需要下载或合并的音频。</p>
          ) : (
            <ol className="output-order">
              {selectedTasks.map((task, index) => (
                <li key={task.id}>
                  <span className="order-number">{String(index + 1).padStart(2, "0")}</span>
                  <span title={task.title}>{task.title}</span>
                  <span className="order-actions">
                    <button type="button" aria-label={`上移 ${task.title}`} disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp size={16} /></button>
                    <button type="button" aria-label={`下移 ${task.title}`} disabled={index === selectedTasks.length - 1} onClick={() => move(index, 1)}><ArrowDown size={16} /></button>
                  </span>
                </li>
              ))}
            </ol>
          )}
          <button className="button button-secondary output-button" type="button" disabled={!selectedIds.length || action !== "idle"} onClick={() => void runOutputAction("download")}>
            {action === "download" ? <LoaderCircle className="spin" size={17} /> : <Download size={17} />}
            批量下载（{selectedIds.length}）
          </button>
          {selectedIds.length > 1 && <p className="output-help">同名文档会在 ZIP 内自动追加序号，不会相互覆盖。</p>}
          <label className="field output-title-field">
            <span className="field-label">合并音频标题</span>
            <input value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} />
          </label>
          <button className="button button-primary output-button" type="button" disabled={selectedIds.length < 2 || !title.trim() || action !== "idle"} onClick={() => void runOutputAction("merge")}>
            {action === "merge" ? <LoaderCircle className="spin" size={17} /> : <Merge size={17} />}
            合并并下载
          </button>
          {error && <div className="message message-error output-message" role="alert">{error}</div>}
          {feedback && <div className="message message-success output-message" role="status"><Check size={17} />{feedback}</div>}
          <p className="output-help">
            {selectedIds.length === 1
              ? "至少选择 2 条完整音频才能合并。"
              : "合并不会删除原始音频；列表顺序就是成品播放顺序。"}
          </p>
        </div>
      </aside>
    </div>
  );
}
