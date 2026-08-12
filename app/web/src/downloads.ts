import type { DownloadArtifact } from "./api";

export function saveArtifact({ blob, filename }: DownloadArtifact): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(url);
}
