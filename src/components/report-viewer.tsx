"use client";

import { createContext, useMemo, useState, useSyncExternalStore } from "react";
import { ArrowLeft, Check, Copy, Download, ExternalLink, Globe2 } from "lucide-react";
import type { HtmlReport } from "@/lib/html-report";
import { reportDocument } from "@/lib/report-document";

// Only saved main documents have a stable URL, including workspace home pages.
export const ReportPageContext = createContext<string | null>(null);

const subscribe = () => () => {};
const client = () => true, server = () => false;

export function DownloadReport({ report }: { report: HtmlReport }) {
  if (!report.html) return null;
  function download() {
    const source = reportDocument(report.html!);
    if (!source) return;
    const href = URL.createObjectURL(new Blob([source], { type: "text/html;charset=utf-8" }));
    const link = document.createElement("a");
    link.download = report.title.replace(/[^\p{L}\p{N} _-]/gu, "_") + ".html";
    link.href = href;
    link.click();
    setTimeout(() => URL.revokeObjectURL(href), 30000);
  }
  return <button className="nb-btn" onClick={download} type="button" title="스크립트와 외부 리소스를 제외한 HTML 저장">
    <Download size={14} /> HTML 저장
  </button>;
}

export function ReportFrame({ report, full = false }: { report: HtmlReport; full?: boolean }) {
  const ready = useSyncExternalStore(subscribe, client, server);
  const source = useMemo(() => ready && report.html ? reportDocument(report.html) : "", [ready, report.html]);
  const [consented, setConsented] = useState("");
  const style = { height: full ? "100%" : report.height ?? 560 };
  const frame = "block min-h-0 w-full flex-1 border-0 bg-white";
  if (report.url) {
    const href = report.url;
    const open = consented === href;
    return <div className="flex min-h-0 flex-col overflow-hidden bg-sidebar" style={open || full ? style : undefined}>
      <div className="flex flex-wrap items-center justify-center gap-2 px-3 py-4 text-sm">
        <Globe2 size={16} />
        <span className="min-w-0 max-w-full truncate" title={href}>{new URL(href).host}</span>
        <button className="nb-btn" type="button" onClick={() => setConsented(open ? "" : href)}>{open ? "닫기" : "외부 페이지 미리보기"}</button>
        <a className="nb-btn" href={href} target="_blank" rel="noopener noreferrer"><ExternalLink size={14} /> 새 탭에서 열기</a>
        {open && <span className="text-xs text-muted">미리보기를 차단한 사이트는 새 탭에서 열어 주세요.</span>}
      </div>
      {open && <iframe className={frame} title={report.title} sandbox="allow-scripts" referrerPolicy="no-referrer" src={href} />}
    </div>;
  }
  if (!source) return <div className="p-5 text-sm text-muted">{ready ? "이 브라우저에서 보고서를 표시할 수 없어요." : "보고서 여는 중…"}</div>;
  return <iframe className={frame} title={report.title} style={style} sandbox="" referrerPolicy="no-referrer" srcDoc={source} />;
}

export function ReportReader({ report, back }: { report: HtmlReport; back?: string }) {
  const [status, setStatus] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(location.href);
      setStatus("복사됨");
    } catch { setStatus("주소창에서 복사하세요"); }
    setTimeout(() => setStatus(""), 2500);
  }
  return <main className="flex h-dvh flex-col bg-background">
    <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line px-4 py-3">
      <a className="inline-flex items-center gap-1.5 text-sm font-semibold" href={back ?? "/w"}>
        <ArrowLeft size={15} /> {back ? "원문" : "Newtion"}
      </a>
      <h1 className="min-w-24 flex-1 truncate border-l border-line pl-3 text-sm font-medium">{report.title}</h1>
      <div className="flex gap-2">
        <button type="button" className="nb-btn" onClick={copy}>
          {status === "복사됨" ? <Check size={14} /> : <Copy size={14} />}{status || "링크 복사"}
        </button>
        <DownloadReport report={report} />
      </div>
    </header>
    <section className="min-h-0 flex-1"><ReportFrame report={report} full /></section>
  </main>;
}
