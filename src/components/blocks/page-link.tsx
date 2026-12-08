"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FileText, Plus, Table2 } from "lucide-react";
import { useWorkspace } from "@/components/workspace-context";
import { createPage } from "@/lib/api";
import { useBlockData, type AnyBlock, type AnyEditor } from "./common";

export const PAGELINK_DEFAULT = { pageId: "" };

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

  return (
    <div ref={ref} className="nb-pagelink" contentEditable={false}>
      {!data.pageId ? (
        editable ? <PagePicker onPick={(id) => set({ pageId: id })} /> : <span className="nb-pagelink-missing">연결된 페이지 없음</span>
      ) : !page ? (
        <span className="nb-pagelink-row nb-pagelink-missing"><FileText size={18} />삭제됐거나 볼 수 없는 페이지</span>
      ) : (
        <a href={href} className="nb-pagelink-row" onClick={(e) => { e.preventDefault(); e.stopPropagation(); router.push(href); }}>
          <span className="nb-pagelink-icon">
            {page.icon ?? (page.kind === "database" ? <Table2 size={18} /> : <FileText size={18} />)}
          </span>
          <span className="nb-pagelink-title">{page.title || "제목 없음"}</span>
        </a>
      )}
    </div>
  );
}

function PagePicker({ onPick }: { onPick: (id: string) => void }) {
  const { pages } = useWorkspace();
  const [q, setQ] = useState("");
  const list = pages
    .filter((p) => (p.title || "제목 없음").toLowerCase().includes(q.trim().toLowerCase()))
    .slice(0, 8);
  return (
    <div className="nb-pagelink-picker">
      <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="연결할 페이지 검색…"
        onKeyDown={(e) => { if (e.key === "Enter" && list[0]) onPick(list[0].id); }} />
      <div>
        {list.map((p) => (
          <button key={p.id} type="button" onClick={() => onPick(p.id)}>
            <span className="nb-pagelink-icon">{p.icon ?? (p.kind === "database" ? <Table2 size={15} /> : <FileText size={15} />)}</span>
            <span className="truncate">{p.title || "제목 없음"}</span>
          </button>
        ))}
        {!list.length && <span className="nb-pagelink-missing">찾는 페이지가 없어요</span>}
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
