"use client";

import { useContext, useRef, useState } from "react";
import { FileUp, Maximize2, Pencil } from "lucide-react";
import { HTML_LIMIT, htmlSize, readReport, reportPath, validateReport, type HtmlReport } from "@/lib/html-report";
import { ReportFrame, DownloadReport, ReportPageContext } from "../report-viewer";
import { Shell, type AnyBlock, type AnyEditor } from "./common";

const message = (e: unknown) => e instanceof Error ? e.message : "보고서를 확인해 주세요.";

function ReportForm({ initial, onSave, onClose }: {
  initial: HtmlReport | null; onSave: (report: HtmlReport) => void; onClose?: () => void;
}) {
  const file = useRef<HTMLInputElement>(null);
  const [link, setLink] = useState(!!initial?.url);
  const [title, setTitle] = useState(initial?.title ?? "");
  const [height, setHeight] = useState(String(initial?.height ?? 560));
  const [html, setHtml] = useState(initial?.html ?? "");
  const [url, setUrl] = useState(initial?.url ?? "");
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<HtmlReport | null>(null);
  const change = () => { setError(""); setPreview(null); };
  const submit = (save: boolean) => {
    try {
      const data = validateReport({ title: title.trim() || "프로젝트 보고서", height: Number(height), ...(link ? { url } : { html }) });
      setError("");
      if (save) onSave(data);
      else setPreview(data);
    } catch (e) { setError(message(e)); }
  };
  async function load(f: File) {
    change();
    try {
      if (!/\.html?$/i.test(f.name)) throw new Error(".html 또는 .htm 파일을 선택해 주세요.");
      if (f.size > HTML_LIMIT) throw new Error("256KB 이하의 HTML 파일을 선택해 주세요.");
      const source = new TextDecoder("utf-8", { fatal: true }).decode(await f.arrayBuffer());
      setHtml(source);
      setTitle((t) => t || f.name.replace(/\.html?$/i, "").slice(0, 120));
    } catch (e) { setError(e instanceof TypeError ? "UTF-8로 저장한 파일을 선택해 주세요." : message(e)); }
  }
  const field = "min-w-0 rounded-md border border-line bg-background px-2.5 py-2 text-sm outline-accent";
  return <div className="grid min-w-0 gap-3" onKeyDown={(e) => e.stopPropagation()} onPaste={(e) => e.stopPropagation()}>
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex gap-1 rounded-lg bg-sidebar p-1">
        {["HTML 파일·코드", "웹 주소"].map((label, i) => <button key={label} type="button" aria-pressed={link === !!i}
          onClick={() => { change(); setLink(!!i); }}
          className="rounded-md px-2.5 py-1 text-xs text-muted aria-pressed:bg-background aria-pressed:font-medium aria-pressed:text-foreground aria-pressed:shadow-sm">{label}</button>)}
      </div>
      {!link && <button type="button" className="nb-btn" onClick={() => file.current?.click()}><FileUp size={14} /> 파일 선택</button>}
      <input className="hidden" ref={file} type="file" accept=".html,.htm,text/html" onChange={(e) => {
        const f = e.target.files?.[0]; e.target.value = ""; if (f) void load(f);
      }} />
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <input aria-label="보고서 제목" className={field + " flex-1 basis-36"} value={title} placeholder="프로젝트 보고서" maxLength={120}
        onChange={(e) => { change(); setTitle(e.target.value); }} />
      <label className="flex items-center gap-1.5 text-xs text-muted">높이
        <input type="number" className={field + " w-20"} value={height} min={240} max={1200} onChange={(e) => { change(); setHeight(e.target.value); }} /> px
      </label>
    </div>
    {link ? <input type="url" aria-label="웹 주소" className={field} placeholder="https://…" value={url} maxLength={2048}
      onChange={(e) => { change(); setUrl(e.target.value); }} /> :
      <textarea aria-label="HTML 코드" rows={7} spellCheck={false} className={field + " w-full resize-y font-mono text-xs"}
        placeholder="HTML 파일을 선택하거나 여기에 코드를 붙여 넣으세요." value={html}
        onChange={(e) => { change(); setHtml(e.target.value); }} />}
    <div className="text-xs leading-relaxed text-muted">
      {link ? "HTTPS 주소만 연결할 수 있어요. 사이트에 따라 새 탭에서만 열릴 수 있어요." :
        <>{Math.ceil(htmlSize(html) / 1024)} / 256KB · UTF-8 · 인라인 CSS, SVG, 접기 지원 · 스크립트와 외부 리소스 차단</>}
      {" · "}<a href="/reports/example" target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">예시 보기 ↗</a>
    </div>
    {error && <p role="alert" className="nb-error">{error}</p>}
    <div className="flex justify-end gap-2">
      {onClose && <button className="nb-btn" type="button" onClick={onClose}>취소</button>}
      <button className="nb-btn" type="button" onClick={() => submit(false)}>미리보기</button>
      <button className="rounded-md bg-accent px-3 py-1.5 text-xs font-medium text-white" type="button" onClick={() => submit(true)}>보고서 저장</button>
    </div>
    {preview && <ReportFrame report={preview} />}
  </div>;
}

export function HtmlReportView({ block, editor }: { block: AnyBlock; editor: AnyEditor }) {
  const report = readReport(block.props.data);
  const editable = editor.isEditable as boolean;
  const [editing, setEditing] = useState(false);
  const pageId = useContext(ReportPageContext);
  const showForm = editable && (editing || !report);
  return <Shell icon="🌐" title={report?.title ?? "HTML 보고서"} className="nb-report" actions={!showForm && report && <>
    {editable && <button className="nb-btn" type="button" onClick={() => setEditing(true)}><Pencil size={13} /> 편집</button>}
    <DownloadReport report={report} />
    {pageId && <a className="nb-btn" href={reportPath(pageId, block.id)} target="_blank" rel="noopener noreferrer">
      <Maximize2 size={13} /> 크게 보기
    </a>}
  </>}>
    {showForm ? <ReportForm initial={report} onClose={report ? () => setEditing(false) : undefined}
      onSave={(next) => {
        if (editor.isEditable && editor.getBlock(block.id)?.type === "htmlReport") {
          editor.updateBlock(block.id, { props: { data: JSON.stringify(next) } });
          setEditing(false);
        }
      }} /> : report ? <ReportFrame report={report} /> : <span className="text-xs text-muted">표시할 HTML 보고서가 없어요.</span>}
  </Shell>;
}
