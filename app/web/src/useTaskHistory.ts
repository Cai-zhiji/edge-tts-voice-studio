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

  return { tasks, error, expandedTasks, refresh, toggle, runAction };
}

function withoutTask(
  tasks: Record<string, TaskDetail>, taskId: string
): Record<string, TaskDetail> {
  const next = { ...tasks };
  delete next[taskId];
  return next;
}

function messageFrom(reason: unknown): string {
  return reason instanceof Error ? reason.message : "操作失败，请稍后重试。";
}
