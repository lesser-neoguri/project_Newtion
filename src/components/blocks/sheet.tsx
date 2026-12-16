"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { addr, computeSheet, display, FormulaError, FUNCTIONS, type Value } from "@/lib/formula";
import { paintSheetCell, sheetColors, type CellColors } from "@/lib/cell-colors";
import { CellPalette } from "../cell-colors";
import { Btn, Shell, useBlockData, type AnyBlock, type AnyEditor } from "./common";

export type SheetData = { cols: number; rows: number; cells: Record<string, string>; colors?: CellColors };

export const SHEET_DEFAULT: SheetData = {
  cols: 4,
  rows: 4,
  cells: {
    A1: "항목", B1: "수량", C1: "단가", D1: "금액",
    A2: "예시 A", B2: "2", C2: "1500", D2: "=B2*C2",
    A3: "예시 B", B3: "1", C3: "3200", D3: "=B3*C3",
    A4: "합계", D4: "=SUM(D2:D3)",
  },
};
export const SHEET_LIMITS = { cols: 26, rows: 500 };

function normalize(d: Partial<SheetData>): SheetData {
  const cols = Math.min(Math.max(Number(d.cols) || 1, 1), SHEET_LIMITS.cols);
  const rows = Math.min(Math.max(Number(d.rows) || 1, 1), SHEET_LIMITS.rows);
  const cells: Record<string, string> = {};
  for (const [k, v] of Object.entries(d.cells ?? {})) if (typeof v === "string" && v !== "" && /^[A-Z]{1,3}\d{1,5}$/.test(k)) cells[k] = v.slice(0, 2000);
  const colors = sheetColors(d.colors, cols, rows);
  return colors ? { cols, rows, cells, colors } : { cols, rows, cells };
}

/** Text copied from Excel / Google Sheets / Numbers: rows by newline, cells by tab. */
export function parseClipboardGrid(text: string): string[][] {
  const lines = text.replace(/\r\n?/g, "\n").replace(/\n$/, "").split("\n");
  return lines.map((l) => l.split("\t"));
}

export function SheetView({ block, editor }: { block: AnyBlock; editor: AnyEditor }) {
  const [raw, set, editable] = useBlockData<SheetData>(block, editor, SHEET_DEFAULT);
  const data = useMemo(() => normalize(raw), [raw]);
  const values = useMemo(() => computeSheet(data.cells), [data.cells]);
  const [sel, setSel] = useState<{ c: number; r: number }>({ c: 0, r: 0 });
  const [editing, setEditingState] = useState<string | null>(null); // draft text while editing the selected cell
  // Mirrors `editing` synchronously: keys typed before the input mounts must append, not restart the draft.
  const editingRef = useRef<string | null>(null);
  const setEditing = (v: string | null) => { editingRef.current = v; setEditingState(v); };
  const [help, setHelp] = useState(false);
  const gridRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const selAddr = addr(Math.min(sel.c, data.cols - 1), Math.min(sel.r, data.rows - 1));
  useEffect(() => { if (editing != null) inputRef.current?.focus(); }, [editing, selAddr]);

  useEffect(() => {
    const grid = gridRef.current;
    if (!grid || !grid.contains(document.activeElement)) return;
    const cell = grid.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!cell) return;
    const rect = cell.getBoundingClientRect(), box = grid.getBoundingClientRect();
    const left = box.left + (grid.querySelector("th")?.clientWidth ?? 0) + 2;
    if (rect.left < left) grid.scrollLeft += rect.left - left;
    else if (rect.right > box.right - 2) grid.scrollLeft += rect.right - box.right + 2;
  }, [selAddr]);

  const writeCells = (patch: Record<string, string>, grow?: { cols?: number; rows?: number }) =>
    set((d) => {
      const cur = normalize(d);
      const cells = { ...cur.cells };
      for (const [k, v] of Object.entries(patch)) { if (v === "") delete cells[k]; else cells[k] = v.slice(0, 2000); }
      return normalize({ ...cur, cols: Math.max(cur.cols, grow?.cols ?? 0), rows: Math.max(cur.rows, grow?.rows ?? 0), cells });
    });

  // Focus the grid right away (keys typed next must not land on <body> while the input unmounts), and
  // again after the re-render in case the browser moved focus when the input went away.
  const focusGrid = () => {
    gridRef.current?.focus({ preventScroll: true });
    requestAnimationFrame(() => { if (editingRef.current == null) gridRef.current?.focus({ preventScroll: true }); });
  };
  const moveSel = (dc: number, dr: number) =>
    setSel((s) => ({ c: Math.min(Math.max(s.c + dc, 0), data.cols - 1), r: Math.min(Math.max(s.r + dr, 0), data.rows - 1) }));

  function commit(dc = 0, dr = 0) {
    const draft = editingRef.current;
    if (draft == null) return;
    if ((data.cells[selAddr] ?? "") !== draft) writeCells({ [selAddr]: draft });
    setEditing(null);
    moveSel(dc, dr);
    focusGrid();
  }

  function onGridKey(e: KeyboardEvent<HTMLDivElement>) {
    if (e.target !== gridRef.current) return; // keys inside the cell input are handled there
    const k = e.key;
    if (editingRef.current != null) {
      // the input is about to mount: keep typed characters in order
      if (k.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); setEditing(editingRef.current + k); }
      return;
    }
    if (k === "ArrowDown") { e.preventDefault(); moveSel(0, 1); }
    else if (k === "ArrowUp") { e.preventDefault(); moveSel(0, -1); }
    else if (k === "ArrowLeft") { e.preventDefault(); moveSel(-1, 0); }
    else if (k === "ArrowRight") { e.preventDefault(); moveSel(1, 0); }
    else if (k === "Tab") { e.preventDefault(); moveSel(e.shiftKey ? -1 : 1, 0); }
    else if (!editable) return;
    else if (k === "Enter" || k === "F2") { e.preventDefault(); setEditing(data.cells[selAddr] ?? ""); }
    else if (k === "Delete" || k === "Backspace") { e.preventDefault(); writeCells({ [selAddr]: "" }); }
    else if (k.length === 1 && !e.metaKey && !e.ctrlKey && !e.altKey && !e.nativeEvent.isComposing) { e.preventDefault(); setEditing(k); }
  }

  function onInputKey(e: KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter") { e.preventDefault(); commit(0, e.shiftKey ? -1 : 1); }
    else if (e.key === "Tab") { e.preventDefault(); commit(e.shiftKey ? -1 : 1, 0); }
    else if (e.key === "Escape") { e.preventDefault(); setEditing(null); focusGrid(); }
  }

  function onPaste(e: ClipboardEvent) {
    if (!editable || !e.clipboardData) return;
    const text = e.clipboardData.getData("text/plain");
    if (!text || (!text.includes("\t") && !text.includes("\n"))) return; // a single value: normal paste into the cell
    e.preventDefault();
    e.stopPropagation(); // the editor would otherwise paste the text as new blocks
    const grid = parseClipboardGrid(text);
    const patch: Record<string, string> = {};
    let maxC = 0, maxR = 0;
    grid.forEach((line, dr) => line.forEach((v, dc) => {
      const c = sel.c + dc, r = sel.r + dr;
      if (c >= SHEET_LIMITS.cols || r >= SHEET_LIMITS.rows) return;
      patch[addr(c, r)] = v;
      maxC = Math.max(maxC, c + 1); maxR = Math.max(maxR, r + 1);
    }));
    writeCells(patch, { cols: maxC, rows: maxR });
    setEditing(null);
  }

  const resize = (dc: number, dr: number) => set((d) => {
    const cur = normalize(d);
    const cols = Math.min(Math.max(cur.cols + dc, 1), SHEET_LIMITS.cols);
    const rows = Math.min(Math.max(cur.rows + dr, 1), SHEET_LIMITS.rows);
    // drop cells that fall outside so removed rows/columns don't come back with old values
    const cells = Object.fromEntries(Object.entries(cur.cells).filter(([k]) => {
      const m = /^([A-Z]+)(\d+)$/.exec(k);
      return m && m[1].length === 1 && m[1].charCodeAt(0) - 65 < cols && Number(m[2]) <= rows;
    }));
    return normalize({ ...cur, cols, rows, cells });
  });

  const pasteRef = useRef(onPaste);
  pasteRef.current = onPaste;
  useEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    const h = (e: ClipboardEvent) => pasteRef.current(e);
    el.addEventListener("paste", h);
    return () => el.removeEventListener("paste", h);
  }, []);

  const lastRowEmpty = !Object.keys(data.cells).some((k) => Number(/\d+$/.exec(k)?.[0]) === data.rows);
  const lastColEmpty = !Object.keys(data.cells).some((k) => k.startsWith(String.fromCharCode(64 + data.cols)) && /^[A-Z]\d/.test(k));

  return (
    <Shell className="nt-sheet" icon="🧮" title="계산 표" actions={<>
      <Btn onClick={() => setHelp((h) => !h)} active={help} title="쓸 수 있는 함수">함수 ƒx</Btn>
      {editable && <>
        <Btn onClick={() => resize(0, 1)} disabled={data.rows >= SHEET_LIMITS.rows} title="맨 아래에 행 추가">+ 행</Btn>
        <Btn onClick={() => resize(1, 0)} disabled={data.cols >= SHEET_LIMITS.cols} title="맨 오른쪽에 열 추가">+ 열</Btn>
        <Btn onClick={() => resize(0, -1)} disabled={data.rows <= 1 || !lastRowEmpty} title={lastRowEmpty ? "마지막 행 삭제" : "마지막 행이 비어 있을 때만 지울 수 있어요"}>− 행</Btn>
        <Btn onClick={() => resize(-1, 0)} disabled={data.cols <= 1 || !lastColEmpty} title={lastColEmpty ? "마지막 열 삭제" : "마지막 열이 비어 있을 때만 지울 수 있어요"}>− 열</Btn>
      </>}
    </>}>
      <div className="sheet-bar mb-1.5 flex items-center gap-2 text-sm">
        <span className="w-12 shrink-0 rounded border border-line px-1.5 py-0.5 text-center font-mono text-xs text-muted" data-sheet-addr>{selAddr}</span>
        {editing != null ? (
          <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted">편집 중 · Enter 저장 · Esc 취소</span>
        ) : (
          <span className="min-w-0 flex-1 truncate font-mono text-xs" data-sheet-formula title={data.cells[selAddr] ?? ""}>{data.cells[selAddr] ?? ""}</span>
        )}
      </div>
      {editable && <CellPalette value={data.colors?.[selAddr]} paint={(color) => {
        if (!editor.isEditable) return;
        commit();
        set((d) => paintSheetCell(normalize(d), selAddr, color));
        focusGrid();
      }} />}
      {help && (
        <div className="mb-2 rounded-md border border-line bg-hover/40 p-2 text-xs" data-sheet-help>
          <div className="mb-1 text-muted">수식은 <code>=</code>로 시작해요. 예: <code>=SUM(A1:A3)</code>, <code>=B2*C2</code>, <code>=IF(A1&gt;10,&quot;많음&quot;,&quot;적음&quot;)</code>. 엑셀에서 여러 칸을 복사해 붙여 넣을 수 있어요.</div>
          <div className="grid gap-x-4 gap-y-0.5 sm:grid-cols-2">
            {FUNCTIONS.map((f) => <div key={f.name}><code className="font-medium">{f.usage}</code> <span className="text-muted">— {f.help}</span></div>)}
          </div>
          <div className="mt-1 text-muted">오류 표시: #DIV/0! 0으로 나눔 · #CYCLE! 순환 참조 · #NAME? 모르는 함수 · #VALUE! 값 형식 · #ERROR! 수식 문법 · #REF! 잘못된 칸</div>
        </div>
      )}
      <div
        ref={gridRef}
        tabIndex={0}
        role="grid"
        aria-label="계산 표"
        aria-readonly={!editable}
        onKeyDown={onGridKey}
        className="sheet-grid max-w-full overflow-x-auto rounded-md border border-line outline-none focus-visible:ring-2 focus-visible:ring-accent/40"
      >
        <table className="border-collapse text-sm" style={{ minWidth: `calc(2.5rem + ${data.cols * 8.75}rem)` }}>
          <thead>
            <tr>
              <th className="sticky left-0 z-10 w-9 min-w-9 border-b border-r border-line bg-hover/60" />
              {Array.from({ length: data.cols }, (_, c) => (
                <th key={c} className={`min-w-[6.5rem] border-b border-r border-line px-1 py-0.5 text-center text-xs font-normal text-muted ${c === sel.c ? "bg-accent/10" : "bg-hover/40"}`}>{String.fromCharCode(65 + c)}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: data.rows }, (_, r) => (
              <tr key={r}>
                <th className={`sticky left-0 z-10 border-b border-r border-line px-1 text-center text-xs font-normal text-muted ${r === sel.r ? "bg-accent/10" : "bg-hover/60"}`}>{r + 1}</th>
                {Array.from({ length: data.cols }, (_, c) => {
                  const a = addr(c, r);
                  const isSel = a === selAddr;
                  const v: Value | undefined = values[a];
                  const err = v instanceof FormulaError;
                  const num = typeof v === "number";
                  return (
                    <td key={c} data-background-color={data.colors?.[a]} role="gridcell" aria-selected={isSel} data-cell={a}
                      onClick={() => {
                        if (isSel) { if (editable && editing == null) setEditing(data.cells[a] ?? ""); return; } // tap a selected cell to edit (phones)
                        if (editing != null) commit();
                        setSel({ c, r });
                        gridRef.current?.focus();
                      }}
                      onDoubleClick={() => { if (editable) { setSel({ c, r }); setEditing(data.cells[a] ?? ""); } }}
                      className={`relative h-7 border-b border-r border-line px-1.5 ${isSel ? "outline outline-2 -outline-offset-2 outline-accent" : ""} ${num ? "text-right tabular-nums" : ""} ${err ? "text-red-500" : ""}`}
                    >
                      {isSel && editing != null ? (
                        <input
                          ref={inputRef}
                          value={editing}
                          aria-label={`${a} 입력`}
                          onChange={(e) => setEditing(e.target.value)}
                          onFocus={(e) => { const el = e.currentTarget; el.setSelectionRange(el.value.length, el.value.length); }}
                          onKeyDown={onInputKey}
                          onBlur={() => commit()}
                          className="absolute inset-0 w-full bg-background px-1.5 font-mono text-[16px] outline-none md:text-sm"
                        />
                      ) : (
                        <span className="block" title={data.cells[a]?.startsWith("=") ? data.cells[a] : undefined}>{display(v)}</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editable && <div className="mt-1 text-[11px] text-muted">칸을 두 번 누르거나 Enter로 편집 · 방향키로 이동 · 엑셀 범위 붙여넣기 가능</div>}
    </Shell>
  );
}
