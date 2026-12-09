"use client";

import { useRef, useState } from "react";
import { FileText, Upload } from "lucide-react";
import { useWorkspace } from "@/components/workspace-context";
import { checkPdf, formatBytes, pdfPath, PDF_DEFAULT, type PdfData } from "@/lib/pdf";
import { pdfHub } from "@/lib/pdf-hub";
import { Shell, useBlockData, type AnyBlock, type AnyEditor } from "./common";

/**
 * A PDF stored in the private "docs" bucket. The block keeps only the path and name; the file is
 * fetched through a short-lived signed URL that Storage gives to members of the workspace only.
 * With `cite`, the block is a one-line reference to a page ("📄 이름 · 3쪽") that opens the viewer there.
 */
export function PdfView({ block, editor }: { block: AnyBlock; editor: AnyEditor }) {
  const [data, set, editable] = useBlockData<PdfData>(block, editor, PDF_DEFAULT);
  const { sb, workspace } = useWorkspace();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const upload = async (file: File) => {
    const bad = checkPdf(file);
    if (bad) return setError(bad);
    setBusy(true);
    setError(null);
    const path = pdfPath(workspace.id, crypto.randomUUID());
    const { error: e } = await sb.storage.from("docs").upload(path, file, { contentType: "application/pdf" });
    setBusy(false);
    if (e) return setError(`올리지 못했어요: ${e.message}`);
    set({ path, name: file.name.slice(0, 200), size: file.size });
    pdfHub.open({ path, name: file.name });
  };

  if (data.path && data.cite) {
    return (
      <div className="nb-pdf-cite" contentEditable={false} data-pdf-cite={data.page ?? 1}>
        <button className="inline-flex items-center gap-1.5 rounded-md border border-line px-2 py-1 text-sm hover:bg-hover"
          onClick={() => pdfHub.open({ path: data.path, name: data.name, page: data.page })}>
          <FileText size={14} className="text-red-500" /> {data.name} · {data.page ?? 1}쪽
        </button>
      </div>
    );
  }

  return (
    <Shell icon="📄" title="PDF" className="nb-pdf">
      <div data-pdf={data.path || "empty"}>
        {data.path ? (
          <div className="flex flex-wrap items-center gap-2">
            <FileText size={20} className="shrink-0 text-red-500" />
            <span className="min-w-0 flex-1 truncate text-sm" data-pdf-name>{data.name || "PDF"}</span>
            {data.size > 0 && <span className="text-xs text-muted">{formatBytes(data.size)}</span>}
            <button data-pdf-open className="rounded-md bg-accent px-2.5 py-1 text-xs text-white"
              onClick={() => pdfHub.open({ path: data.path, name: data.name })}>
              나란히 보기
            </button>
          </div>
        ) : editable ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <button disabled={busy} onClick={() => input.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1 hover:bg-hover disabled:opacity-50">
              <Upload size={14} /> {busy ? "올리는 중…" : "PDF 올리기"}
            </button>
            <span className="text-xs text-muted">50MB까지 · 이 워크스페이스 멤버만 볼 수 있어요</span>
            <input ref={input} type="file" accept="application/pdf,.pdf" className="hidden" data-pdf-input
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(f); }} />
          </div>
        ) : (
          <span className="text-sm text-muted">아직 PDF가 없어요.</span>
        )}
        {error && <p className="mt-1 text-xs text-red-500" role="alert">{error}</p>}
      </div>
    </Shell>
  );
}
