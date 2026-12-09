"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Quote, X, ZoomIn, ZoomOut } from "lucide-react";
import { useWorkspace } from "./workspace-context";
import { pdfHub, useOpenPdf } from "@/lib/pdf-hub";
import { usePageAiTools } from "@/lib/ai-hub";
import { clampPage } from "@/lib/pdf";

/* eslint-disable @typescript-eslint/no-explicit-any -- pdf.js types are loaded lazily */
type PdfDoc = any;

const MAX_PAGES = 500;

/**
 * Side-by-side PDF viewer (desktop: right column next to the editor; phone: full screen sheet).
 * The file is fetched once through a 60-second signed URL and rendered with pdf.js; nothing is cached
 * in a public place. Pages render when scrolled into view.
 */
export function PdfPanel({ variant }: { variant: "side" | "sheet" }) {
  const open = useOpenPdf();
  const { sb } = useWorkspace();
  const tools = usePageAiTools();
  const [doc, setDoc] = useState<PdfDoc | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [page, setPage] = useState(1);
  const [width, setWidth] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    let task: { destroy?: () => Promise<void> } | null = null;
    setDoc(null);
    setError(null);
    (async () => {
      const { data, error: e } = await sb.storage.from("docs").createSignedUrl(open.path, 60);
      if (!alive) return;
      if (e || !data?.signedUrl) return setError("이 PDF를 열 수 없어요. 권한이 없거나 삭제된 파일이에요.");
      try {
        const res = await fetch(data.signedUrl);
        if (!res.ok) throw new Error(String(res.status));
        const bytes = new Uint8Array(await res.arrayBuffer());
        const pdfjs: any = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc ||= new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
        task = pdfjs.getDocument({ data: bytes, isEvalSupported: false });
        const loaded = await (task as unknown as { promise: Promise<PdfDoc> }).promise;
        if (!alive) return;
        setDoc(loaded);
      } catch (err) {
        console.error("pdf", err);
        if (alive) setError("PDF를 읽지 못했어요.");
      }
    })();
    return () => { alive = false; void task?.destroy?.().catch(() => {}); };
  }, [open?.path, open?.nonce, sb]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth - 24));
    ro.observe(el);
    return () => ro.disconnect();
  }, [open]);

  const count = doc ? Math.min(doc.numPages, MAX_PAGES) : 0;
  const goTo = useCallback((n: number) => {
    const target = scroller.current?.querySelector(`[data-pdf-page="${n}"]`);
    target?.scrollIntoView({ block: "start" });
    setPage(n);
  }, []);

  // Jump to the requested page once the document is ready.
  useEffect(() => {
    if (!doc || !open) return;
    const n = clampPage(open.page, count);
    requestAnimationFrame(() => goTo(n));
  }, [doc, open, count, goTo]);

  // Current page = the page at the top of the viewer.
  const onScroll = () => {
    const el = scroller.current;
    if (!el) return;
    const top = el.getBoundingClientRect().top;
    const pages = [...el.querySelectorAll<HTMLElement>("[data-pdf-page]")];
    const cur = pages.find((p) => p.getBoundingClientRect().bottom > top + 40);
    if (cur) setPage(Number(cur.dataset.pdfPage));
  };

  if (!open) return null;
  const cite = () => {
    tools?.insertAnswer([{ type: "pdf", props: { data: JSON.stringify({ path: open.path, name: open.name, size: 0, page, cite: true }) } }]);
  };
  const shell = variant === "side"
    ? "flex w-[min(46vw,720px)] shrink-0 flex-col border-l border-line bg-background"
    : "fixed inset-0 z-[96] flex flex-col bg-background";

  return (
    <aside className={shell} data-pdf-panel={open.path} aria-label="PDF 보기" style={variant === "sheet" ? { paddingBottom: "env(safe-area-inset-bottom)" } : undefined}>
      <div className="flex items-center gap-1 border-b border-line px-3 py-2 text-sm">
        <span className="min-w-0 flex-1 truncate font-medium" title={open.name}>📄 {open.name}</span>
        {count > 0 && (
          <label className="flex items-center gap-1 text-xs text-muted">
            <input aria-label="쪽 번호" className="w-12 rounded border border-line bg-transparent px-1 py-0.5 text-right text-base text-foreground sm:text-xs" inputMode="numeric"
              value={page} onChange={(e) => setPage(Number(e.target.value) || page)}
              onKeyDown={(e) => { if (e.key === "Enter") goTo(clampPage(Number((e.target as HTMLInputElement).value), count, page)); }} />
            / <span data-pdf-count>{count}</span>
          </label>
        )}
        <button title="축소" onClick={() => setZoom((z) => Math.max(0.5, +(z - 0.25).toFixed(2)))} className="rounded p-1.5 hover:bg-hover"><ZoomOut size={16} /></button>
        <button title="확대" onClick={() => setZoom((z) => Math.min(3, +(z + 0.25).toFixed(2)))} className="rounded p-1.5 hover:bg-hover"><ZoomIn size={16} /></button>
        {tools?.canEdit && count > 0 && (
          <button title="이 쪽을 본문에 인용" data-pdf-cite-btn onClick={cite} className="flex items-center gap-1 rounded p-1.5 text-xs hover:bg-hover"><Quote size={14} /> 인용</button>
        )}
        <button title="PDF 닫기" onClick={() => pdfHub.close()} className="rounded p-1.5 hover:bg-hover"><X size={16} /></button>
      </div>
      <div ref={scroller} onScroll={onScroll} className="scrollbar-thin flex-1 overflow-auto bg-hover/60 p-3">
        {error && <p className="p-4 text-sm text-red-500" role="alert" data-pdf-error>{error}</p>}
        {!error && !doc && <p className="p-4 text-sm text-muted">불러오는 중…</p>}
        {doc && width > 0 && Array.from({ length: count }, (_, i) => (
          <PdfPage key={`${open.nonce}-${i}`} doc={doc} n={i + 1} width={width * zoom} root={scroller.current} />
        ))}
        {doc && doc.numPages > MAX_PAGES && <p className="p-2 text-center text-xs text-muted">앞 {MAX_PAGES}쪽까지만 보여요.</p>}
      </div>
    </aside>
  );
}

function PdfPage({ doc, n, width, root }: { doc: PdfDoc; n: number; width: number; root: HTMLElement | null }) {
  const holder = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [visible, setVisible] = useState(n <= 2);
  const [ratio, setRatio] = useState(1.414);

  useEffect(() => {
    const el = holder.current;
    if (!el) return;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) setVisible(true); }, { root, rootMargin: "800px 0px" });
    io.observe(el);
    return () => io.disconnect();
  }, [root]);

  useEffect(() => {
    if (!visible) return;
    let task: any = null;
    let cancelled = false;
    (async () => {
      const p = await doc.getPage(n);
      if (cancelled) return;
      const base = p.getViewport({ scale: 1 });
      setRatio(base.height / base.width);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const vp = p.getViewport({ scale: (width / base.width) * dpr });
      const c = canvas.current;
      if (!c) return;
      c.width = Math.floor(vp.width);
      c.height = Math.floor(vp.height);
      task = p.render({ canvas: c, canvasContext: c.getContext("2d"), viewport: vp });
      await task.promise.catch(() => {});
    })();
    return () => { cancelled = true; task?.cancel?.(); };
  }, [doc, n, width, visible]);

  return (
    <div ref={holder} data-pdf-page={n} className="mx-auto mb-3 bg-white shadow" style={{ width, height: width * ratio }}>
      <canvas ref={canvas} style={{ width: "100%", height: "100%" }} aria-label={`${n}쪽`} />
    </div>
  );
}
