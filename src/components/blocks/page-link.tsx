"use client";

import { useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { FileText, Plus, Sparkles, Table2 } from "lucide-react";
import { askAboutPage } from "@/lib/ai-hub";
import { useWorkspace } from "@/components/workspace-context";
import { createPage } from "@/lib/api";
import { linkedPageIds, pageCandidates } from "@/lib/page-pick";
import { useBlockData, type AnyBlock, type AnyEditor } from "./common";

/**
 * Block data is only {pageId} (plus a short-lived "pending" while "/새 하위 페이지" creates the page).
 * Titles are never stored: every reader sees the title from their own permitted page list.
 */
export const PAGELINK_DEFAULT: { pageId: string; pending?: number } = { pageId: "" };
/** A creation that hasn't finished after this long (tab closed mid-way) falls back to the picker. */
const PENDING_MS = 15000;

/** A subpage (or any page) placed inside the body, Notion-style: icon + title, click to open. */
export function PageLinkView({ block, editor }: { block: AnyBlock; editor: AnyEditor }) {
  const [data, set, editable] = useBlockData(block, editor, PAGELINK_DEFAULT);
  const { pages, workspace } = useWorkspace();
  const router = useRouter();
  const ref = useRef<HTMLDivElement>(null);

  // Same as Shell: a tap belongs to the link, not to "select this block".
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const stop = (e: Event) => e.stopPropagation();
    el.addEventListener("mousedown", stop);
    el.addEventListener("touchstart", stop);
    return () => { el.removeEventListener("mousedown", stop); el.removeEventListener("touchstart", stop); };
  }, []);

  const page = pages.find((p) => p.id === data.pageId);
  const href = `/w/${workspace.id}/p/${data.pageId}`;
  // Compared with when this view mounted: a page reopened long after an unfinished creation shows the picker.
  const [mountedAt] = useState(() => Date.now());
  const pending = !data.pageId && typeof data.pending === "number" && mountedAt - data.pending < PENDING_MS;
  const [ctx, setCtx] = useState(false);
  useEffect(() => {
    if (!ctx) return;
    const close = () => setCtx(false);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("pointerdown", close); window.removeEventListener("keydown", onKey); };
  }, [ctx]);
  const remove = () => { try { editor.removeBlocks([block.id]); } catch { /* already gone */ } };

  return (
    <div ref={ref} className="nb-pagelink" contentEditable={false} data-page-id={data.pageId || undefined}>
      {pending ? (
        <span className="nb-pagelink-row nb-pagelink-missing" role="status"><FileText size={18} />새 하위 페이지 만드는 중…</span>
      ) : !data.pageId ? (
        editable
          ? <PagePicker editor={editor} onPick={(id) => set({ pageId: id })} onCancel={remove} />
          : <span className="nb-pagelink-missing">연결된 페이지 없음</span>
      ) : !page ? (
        <span className="nb-pagelink-row nb-pagelink-missing"><FileText size={18} />삭제됐거나 볼 수 없는 페이지</span>
      ) : (
        <a href={href} className="nb-pagelink-row" onClick={(e) => { e.preventDefault(); e.stopPropagation(); router.push(href); }}
          onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); setCtx(true); }}>
          <span className="nb-pagelink-icon">
            {page.icon ?? (page.kind === "database" ? <Table2 size={18} /> : <FileText size={18} />)}
          </span>
          <span className="nb-pagelink-title">{page.title || "제목 없음"}</span>
        </a>
      )}
      {ctx && page && (
        <div role="menu" className="absolute z-50 mt-1 w-56 rounded-lg border border-line bg-background py-1 text-sm shadow-lg" onPointerDown={(e) => e.stopPropagation()}>
          <button role="menuitem" className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-hover" onClick={() => { setCtx(false); router.push(href); }}>
            <FileText size={14} /> 열기
          </button>
          <button role="menuitem" className="flex w-full items-center gap-2 px-3 py-1.5 text-left hover:bg-hover" onClick={() => { setCtx(false); askAboutPage(page.id); }}>
            <Sparkles size={14} /> 이 페이지에서 찾기/질문
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * "기존 페이지 넣기": pages of this workspace the reader can open (RLS-loaded list), searched by title.
 * The current page and pages already placed in this document can't be picked (no self-link, no duplicates).
 * Nothing about the picked page changes: it isn't moved, copied or re-shared.
 */
function PagePicker({ editor, onPick, onCancel }: { editor: AnyEditor; onPick: (id: string) => void; onCancel: () => void }) {
  const { pages } = useWorkspace();
  const params = useParams<{ pageId?: string }>();
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const linked = linkedPageIds(editor.document as any);
  const list = pageCandidates(pages, q, { selfId: params?.pageId ?? null, linked });
  const pickable = list.filter((c) => !c.linked);
  const cur = pickable[Math.min(at, Math.max(pickable.length - 1, 0))];
  const pick = (id: string) => {
    // re-check at the moment of picking (a collaborator may have just placed it)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (linkedPageIds(editor.document as any).has(id)) return;
    onPick(id);
  };
  return (
    <div className="nb-pagelink-picker">
      <div className="nb-pagelink-search">
        <input autoFocus value={q} placeholder="넣을 페이지 제목 검색…" aria-label="넣을 페이지 검색"
          role="combobox" aria-expanded aria-controls="nb-pagelink-list"
          onChange={(e) => { setQ(e.target.value); setAt(0); }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) return; // Korean IME: wait for the syllable
            if (e.key === "ArrowDown") { e.preventDefault(); setAt((i) => Math.min(i + 1, pickable.length - 1)); }
            if (e.key === "ArrowUp") { e.preventDefault(); setAt((i) => Math.max(i - 1, 0)); }
            if (e.key === "Enter" && cur) { e.preventDefault(); pick(cur.page.id); }
            if (e.key === "Escape") { e.preventDefault(); onCancel(); }
          }} />
        <button type="button" className="nb-pagelink-cancel" onClick={onCancel}>취소</button>
      </div>
      <div id="nb-pagelink-list" role="listbox" aria-label="넣을 수 있는 페이지">
        {list.map(({ page: p, linked: already }) => (
          <button key={p.id} type="button" role="option" aria-selected={cur?.page.id === p.id} disabled={already}
            className={cur?.page.id === p.id ? "nb-on" : ""} onClick={() => pick(p.id)}>
            <span className="nb-pagelink-icon">{p.icon ?? (p.kind === "database" ? <Table2 size={15} /> : <FileText size={15} />)}</span>
            <span className="truncate">{p.title || "제목 없음"}</span>
            {already && <span className="nb-pagelink-note">이미 이 문서에 있어요</span>}
          </button>
        ))}
        {!list.length && <span className="nb-pagelink-missing">찾는 페이지가 없어요 (이 워크스페이스에서 볼 수 있는 페이지만 보여요)</span>}
      </div>
    </div>
  );
}

export const PAGEGRID_DEFAULT = { parent: "root" };

/** Pages as cards in a grid, in sidebar order: the workspace's top-level pages ("root") or a page's children. */
export function PageGridView({ block, editor }: { block: AnyBlock; editor: AnyEditor }) {
  const [data, , editable] = useBlockData(block, editor, PAGEGRID_DEFAULT);
  const { pages, workspace, sb, me, upsertPageLocal } = useWorkspace();
  const router = useRouter();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const stop = (e: Event) => e.stopPropagation();
    el.addEventListener("mousedown", stop);
    el.addEventListener("touchstart", stop);
    return () => { el.removeEventListener("mousedown", stop); el.removeEventListener("touchstart", stop); };
  }, []);

  const parent = data.parent === "root" ? null : data.parent;
  const list = pages.filter((p) => p.parent_id === parent && p.id !== workspace.home_page_id);
  const open = (id: string) => router.push(`/w/${workspace.id}/p/${id}`);

  return (
    <div ref={ref} className="nb-pagegrid" contentEditable={false}>
      {list.map((p) => (
        <a key={p.id} href={`/w/${workspace.id}/p/${p.id}`} className="nb-pagecard"
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); open(p.id); }}>
          <span className="nb-pagecard-icon">{p.icon ?? (p.kind === "database" ? <Table2 size={22} /> : <FileText size={22} />)}</span>
          <span className="nb-pagecard-title">{p.title || "제목 없음"}</span>
        </a>
      ))}
      {editable && (
        <button type="button" className="nb-pagecard nb-pagecard-new" onClick={async () => {
          const p = await createPage(sb, { workspaceId: workspace.id, userId: me.id, parentId: parent });
          upsertPageLocal(p);
          open(p.id);
        }}>
          <Plus size={18} /> 새 페이지
        </button>
      )}
      {!list.length && !editable && <span className="nb-pagelink-missing">아직 페이지가 없어요</span>}
    </div>
  );
}
