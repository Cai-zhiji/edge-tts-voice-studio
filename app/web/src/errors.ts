export function messageFrom(reason: unknown): string {
  return reason instanceof Error ? reason.message : "操作失败，请稍后重试。";
}
