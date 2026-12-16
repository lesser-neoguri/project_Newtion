"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useBlockNoteEditor } from "@blocknote/react";
import type { BlockNoteEditor } from "@blocknote/core";
import { Check, PaintBucket, Slash } from "lucide-react";
import { CELL_COLORS, type CellColor } from "@/lib/cell-colors";

export function CellPalette({ value, paint }: {
  value?: string; paint: (color: CellColor | null) => void;
}) {
  return (
    <div className="nt-cell-palette" role="group" aria-label="셀 배경색" contentEditable={false}
      onMouseDown={(e) => e.preventDefault()}>
      <span><PaintBucket size={15} />셀 배경색</span>
      <div className="nt-swatches">
        {(Object.keys(CELL_COLORS) as CellColor[]).map((color) => (
          <button key={color} type="button" title={CELL_COLORS[color]} aria-label={CELL_COLORS[color]}
            aria-pressed={value === color} onClick={() => paint(color)}>
            <span data-background-color={color}>{value === color && <Check size={14} />}</span>
          </button>
        ))}
      </div>
      <button type="button" className="nt-reset" title="셀 배경색 해제" aria-label="셀 배경색 해제"
        disabled={!value || value === "default"} onClick={() => paint(null)}><Slash size={13} />해제</button>
    </div>
  );
}

type Selection = BlockNoteEditor["prosemirrorState"]["selection"];
function cellAt({ $from, $to }: Selection) {
  for (let d = $from.depth; d > 0; d--) {
    const node = $from.node(d);
    if (node.type.name !== "tableCell" && node.type.name !== "tableHeader") continue;
    if ($to.pos > $from.end(d)) return;
    return { pos: $from.before(d), color: node.attrs.backgroundColor as string };
  }
}

/** Keep the controls outside the table's editable content and its horizontal scroll area. */
export function TableCellColors() {
  const editor = useBlockNoteEditor();
  const [active, setActive] = useState<{ host: HTMLElement; pos: number; color: string } | null>(null);
  useEffect(() => {
    let frame = 0;
    const refresh = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!editor.domElement || !editor.isEditable) return setActive(null);
        const cell = cellAt(editor.prosemirrorState.selection);
        const td = cell && editor.prosemirrorView.nodeDOM(cell.pos);
        const host = td instanceof HTMLElement ? td.closest<HTMLElement>('.bn-block-content[data-content-type="table"]') : null;
        if (!host || !cell) return setActive(null);
        setActive((prev) => prev?.host === host && prev.pos === cell.pos && prev.color === cell.color
          ? prev : { host, ...cell });
      });
    };
    refresh();
    const offSelect = editor.onSelectionChange(refresh, true);
    const offChange = editor.onChange(refresh);
    return () => { offSelect(); offChange(); cancelAnimationFrame(frame); };
  }, [editor]);

  if (!active) return null;
  const paint = (color: CellColor | null) => {
    if (!editor.isEditable || !active.host.isConnected) return;
    editor.transact((tr) => {
      const cell = cellAt(tr.selection);
      // Recheck the live selection instead of writing a cached copy of the table.
      if (cell?.pos === active.pos && cell.color !== (color ?? "default"))
        tr.setNodeAttribute(cell.pos, "backgroundColor", color ?? "default");
    });
    editor.focus();
  };
  return createPortal(<CellPalette value={active.color} paint={paint} />, active.host);
}
