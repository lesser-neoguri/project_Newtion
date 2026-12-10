"use client";

import { useRef, useState } from "react";
import { AddBlockButton, DragHandleButton, SideMenu, useBlockNoteEditor, useExtensionState } from "@blocknote/react";
import { SideMenuExtension } from "@blocknote/core/extensions";
import type { Node as PMNode } from "prosemirror-model";
import type { Transaction } from "prosemirror-state";

/** Any BlockNote editor, whatever its schema (only `transact` is used). */
type Transactable = { transact: <T>(fn: (tr: Transaction) => T) => T };

function findBlock(doc: PMNode, id: string) {
  let found: { node: PMNode; pos: number } | undefined;
  doc.descendants((node, pos) => {
    if (found) return false;
    if (node.type.name === "blockContainer" && node.attrs.id === id) { found = { node, pos }; return false; }
    return true;
  });
  return found;
}

/**
 * Moves a block (with its children) right before or after another block, as one transaction on the
 * same ProseMirror node: id, comments and content are kept, and collaborators see the move live.
 */
export function moveBlock(editor: Transactable, id: string, targetId: string, place: "before" | "after") {
  editor.transact((tr) => {
    const src = findBlock(tr.doc, id);
    const dst = findBlock(tr.doc, targetId);
    if (!src || !dst) return;
    const end = src.pos + src.node.nodeSize;
    if (dst.pos >= src.pos && dst.pos < end) return; // onto itself or into its own children
    const at = place === "before" ? dst.pos : dst.pos + dst.node.nodeSize;
    if (at === src.pos || at === end) return; // already there
    const $src = tr.doc.resolve(src.pos);
    // The last child of a nested group takes the (then empty) group with it.
    const [from, to] = $src.parent.childCount === 1 && $src.depth > 1 ? [$src.before(), $src.after()] : [src.pos, end];
    tr.delete(from, to);
    tr.insert(tr.mapping.map(at), src.node);
  });
}

/** The block (not the dragged one or its children) the pointer is over, and which half. */
function dropTarget(root: HTMLElement, dragged: HTMLElement | null, y: number) {
  let best: { id: string; place: "before" | "after"; dist: number } | null = null;
  for (const outer of root.querySelectorAll<HTMLElement>(".bn-block-outer[data-id]")) {
    if (dragged && dragged.contains(outer)) continue;
    // Newtion's own (React) blocks have one more wrapper around their content.
    const content = outer.querySelector<HTMLElement>(":scope > .bn-block > .bn-block-content, :scope > .bn-block > .react-renderer > .bn-block-content");
    if (!content) continue;
    const r = content.getBoundingClientRect();
    if (!r.height) continue;
    const dist = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
    if (!best || dist < best.dist) best = { id: outer.dataset.id!, place: y < r.top + r.height / 2 ? "before" : "after", dist };
    if (dist === 0) break;
  }
  return best;
}

/**
 * BlockNote's drag handle (click still opens its menu), but dragging moves the block live: it jumps
 * into place as the pointer passes other blocks, instead of moving only on drop.
 */
function LiveDragHandle() {
  const editor = useBlockNoteEditor();
  const block = useExtensionState(SideMenuExtension, { selector: (s) => s?.block });
  const swallowClick = useRef(false);
  const [dragging, setDragging] = useState<string | null>(null);

  const start = (e: React.PointerEvent) => {
    if (!block || e.button !== 0 || !editor.isEditable) return;
    const id = block.id;
    const startY = e.clientY;
    let started = false;
    let lastY = startY;
    let scrollTimer: ReturnType<typeof setInterval> | undefined;
    const root = () => editor.domElement;
    const blockEl = () => root()?.querySelector<HTMLElement>(`.bn-block-outer[data-id="${CSS.escape(id)}"]`) ?? null;
    const step = () => {
      const r = root();
      if (!r) return;
      const t = dropTarget(r, blockEl(), lastY);
      if (t) moveBlock(editor, id, t.id, t.place);
    };
    // Near the top/bottom of the page's scroll area, keep scrolling (and keep moving the block).
    const autoScroll = () => {
      const scroller = root()?.closest(".overflow-y-auto") as HTMLElement | null;
      if (!scroller) return;
      const box = scroller.getBoundingClientRect();
      const dy = lastY < box.top + 48 ? -12 : lastY > box.bottom - 48 ? 12 : 0;
      if (dy) { scroller.scrollBy({ top: dy }); step(); }
    };
    const onMove = (ev: PointerEvent) => {
      lastY = ev.clientY;
      if (!started) {
        if (Math.abs(ev.clientY - startY) < 4) return;
        started = true;
        setDragging(id);
        document.body.classList.add("nb-block-dragging");
        scrollTimer = setInterval(autoScroll, 30);
      }
      ev.preventDefault();
      step();
    };
    const finish = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", finish);
      clearInterval(scrollTimer);
      if (!started) return;
      document.body.classList.remove("nb-block-dragging");
      setDragging(null);
      swallowClick.current = true; // the click ending a drag doesn't open the handle's menu
      setTimeout(() => { swallowClick.current = false; }, 0);
    };
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", finish);
  };

  return (
    <span
      style={{ display: "contents" }}
      onPointerDownCapture={start}
      // No native drag (it only moves the block on drop); pointer events do the moving instead.
      onDragStartCapture={(e) => { e.preventDefault(); e.stopPropagation(); }}
      onClickCapture={(e) => { if (swallowClick.current) { e.preventDefault(); e.stopPropagation(); } }}
    >
      <DragHandleButton />
      {dragging && <style>{`.bn-block-outer[data-id="${CSS.escape(dragging)}"] > .bn-block .bn-block-content { background: var(--hover); border-radius: 4px; box-shadow: 0 1px 6px rgb(0 0 0 / .12); }`}</style>}
    </span>
  );
}

/** The side menu: + button and the live drag handle. */
export function LiveSideMenu() {
  return (
    <SideMenu>
      <AddBlockButton />
      <LiveDragHandle />
    </SideMenu>
  );
}
