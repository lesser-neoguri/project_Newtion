/** PDF block helpers (pure). Files live in the private "docs" bucket under "<workspace_id>/<uuid>.pdf". */
export const PDF_MAX_BYTES = 50 * 1024 * 1024;

export type PdfData = { path: string; name: string; size: number; page?: number; cite?: boolean };
export const PDF_DEFAULT: PdfData = { path: "", name: "", size: 0 };

export function pdfPath(workspaceId: string, id: string) {
  return `${workspaceId}/${id}.pdf`;
}

export function checkPdf(file: { name: string; type: string; size: number }): string | null {
  const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
  if (!isPdf) return "PDF 파일만 올릴 수 있어요.";
  if (file.size > PDF_MAX_BYTES) return "50MB 이하 PDF만 올릴 수 있어요.";
  if (file.size === 0) return "빈 파일이에요.";
  return null;
}

export function formatBytes(n: number) {
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)}MB`;
  if (n >= 1024) return `${Math.round(n / 1024)}KB`;
  return `${n}B`;
}

/** Page numbers typed by a person: clamp to 1..count, NaN → current. */
export function clampPage(v: number, count: number, current = 1) {
  if (!Number.isFinite(v)) return current;
  return Math.min(Math.max(1, Math.round(v)), Math.max(1, count));
}
