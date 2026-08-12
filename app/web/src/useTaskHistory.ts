import { useCallback, useEffect, useRef, useState } from "react";

import {
  cancelTask,
  deleteTask,
  getTask,
  getTasks,
  mergeTask,
  regenerateTask,
  retryTask,
  type TaskDetail,
  type TaskSummary,
} from "./api";
import { messageFrom } from "./errors";

export type TaskOperation = "cancel" | "retry" | "regenerate" | "merge" | "delete";

export function useTaskHistory({
  archived = false,
  enabled = true,
}: { archived?: boolean; enabled?: boolean } = {}) {
  const [tasks, setTasks] = useState<TaskSummary[]>([]);
  const [error, setError] = useState("");
  const [expandedTasks, setExpandedTasks] = useState<Record<string, TaskDetail>>({});
  const expandedTasksRef = useRef<Record<string, TaskDetail>>({});

  const refresh = useCallback(async () => {
    try {
      const latestTasks = await getTasks(archived);
      setTasks(latestTasks);
      const expandedIds = Object.keys(expandedTasksRef.current);
      if (expandedIds.length) {
        const details = await Promise.all(expandedIds.map((taskId) => getTask(taskId)));
        setExpandedTasks(Object.fromEntries(details.map((detail) => [detail.id, detail])));
      }
      setError("");
    } catch (reason) {
      setError(messageFrom(reason));
    }
  }, [archived]);

  useEffect(() => {
    expandedTasksRef.current = expandedTasks;
  }, [expandedTasks]);

  useEffect(() => {
    if (enabled) void refresh();
  }, [enabled, refresh]);

  const hasActiveTasks = tasks.some((task) => (
    task.status === "queued" || task.status === "running" || task.merge_status === "merging"
  ));

  useEffect(() => {
    if (!enabled || archived || !hasActiveTasks) return;
    const timer = window.setInterval(() => { void refresh(); }, 1_000);
    return () => window.clearInterval(timer);
  }, [archived, enabled, hasActiveTasks, refresh]);

  const toggle = useCallback(async (taskId: string) => {
    if (expandedTasksRef.current[taskId]) {
      setExpandedTasks((current) => withoutTask(current, taskId));
      return;
    }
    try {
      const detail = await getTask(taskId);
      setExpandedTasks((current) => ({ ...current, [taskId]: detail }));
    } catch (reason) {
      setError(messageFrom(reason));
    }
  }, []);

  const runAction = useCallback(async (taskId: string, operation: TaskOperation) => {
    setError("");
    try {
      if (operation === "cancel") await cancelTask(taskId);
      if (operation === "retry") await retryTask(taskId);
      if (operation === "regenerate") await regenerateTask(taskId);
      if (operation === "merge") await mergeTask(taskId);
      if (operation === "delete") await deleteTask(taskId);
      setExpandedTasks((current) => withoutTask(current, taskId));
      await refresh();
    } catch (reason) {
      setError(messageFrom(reason));
    }
  }, [refresh]);

  const deleteMany = useCallback(async (taskIds: string[]) => {
    setError("");
    const results = await Promise.allSettled(taskIds.map((taskId) => deleteTask(taskId)));
    const failedIds = taskIds.filter((_, index) => results[index].status === "rejected");
    const deletedIds = taskIds.filter((_, index) => results[index].status === "fulfilled");
    setExpandedTasks((current) => deletedIds.reduce(withoutTask, current));
    await refresh();
    if (failedIds.length) {
      const firstFailure = results.find((result) => result.status === "rejected");
      setError(firstFailure?.status === "rejected" ? messageFrom(firstFailure.reason) : "部分历史任务删除失败。");
    }
    return { deletedCount: deletedIds.length, failedIds };
  }, [refresh]);

  return { tasks, error, expandedTasks, refresh, toggle, runAction, deleteMany };
}

function withoutTask(
  tasks: Record<string, TaskDetail>, taskId: string
): Record<string, TaskDetail> {
  const next = { ...tasks };
  delete next[taskId];
  return next;
}
