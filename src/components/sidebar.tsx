"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ChevronRight, ChevronsUpDown, FileText, GripVertical, Home, LayoutTemplate, LogOut, MoreHorizontal, Plus, Search,
  Settings, Sparkles, Star, Table2, Trash2, PanelLeftClose, Check, MessageCircle,
} from "lucide-react";
import { askAboutPage } from "@/lib/ai-hub";
import { useWorkspace } from "./workspace-context";
import { useDm } from "./dm";
import { Avatar, MenuItem, Popover } from "./ui";
import { createPage, setArchived } from "@/lib/api";
import { moveId } from "@/lib/workspace-order";
import type { PageMeta } from "@/lib/types";

const EXPANDED_KEY = "newtion:expanded";

function useExpanded() {
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  useEffect(() => {
    try {
      setExpanded(new Set(JSON.parse(localStorage.getItem(EXPANDED_KEY) || "[]")));
    } catch {}
  }, []);
  const toggle = (id: string, force?: boolean) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      const open = force ?? !next.has(id);
      if (open) next.add(id);
      else next.delete(id);
      try { localStorage.setItem(EXPANDED_KEY, JSON.stringify([...next])); } catch {}
      return next;
    });
  return { expanded, toggle };
}

export function Sidebar({ onCollapse }: { onCollapse: () => void }) {
  const ws = useWorkspace();
  const dm = useDm();
  const { sb, me, workspace, pages, favorites, canEdit, online, ui } = ws;
  const router = useRouter();
  const [wsMenu, setWsMenu] = useState(false);
  const { expanded, toggle } = useExpanded();

  const children = useMemo(() => {
    const map = new Map<string | null, PageMeta[]>();
    for (const p of pages) {
      if (p.id === workspace.home_page_id) continue; // the home page has its own nav entry
      const key = p.parent_id;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(p);
    }
    return map;
  }, [pages, workspace.home_page_id]);

  async function newPage(parentId: string | null) {
    const page = await createPage(sb, { workspaceId: workspace.id, userId: me.id, parentId });
    ws.upsertPageLocal(page);
    if (parentId) toggle(parentId, true);
    router.push(`/w/${workspace.id}/p/${page.id}`);
  }

  async function signOut() {
    await sb.auth.signOut();
    router.replace("/login");
  }

  const favPages = pages.filter((p) => favorites.has(p.id));

  return (
    <aside className="flex h-full w-full shrink-0 flex-col border-r border-line bg-sidebar text-sm md:w-64">
      {/* Workspace switcher */}
      <div className="relative flex items-center gap-1 p-2">
        <button onClick={() => setWsMenu((v) => !v)} aria-label="워크스페이스 전환" aria-expanded={wsMenu} className="flex min-w-0 flex-1 items-center gap-2 rounded-md px-2 py-1.5 hover:bg-hover">
          <span className="text-lg">{workspace.icon}</span>
          <span className="truncate font-semibold">{workspace.name}</span>
          <ChevronsUpDown size={14} className="ml-auto shrink-0 text-muted" />
        </button>
        <button onClick={onCollapse} title="사이드바 닫기" className="rounded p-1.5 text-muted hover:bg-hover">
          <PanelLeftClose size={16} />
        </button>
        <Popover open={wsMenu} onClose={() => setWsMenu(false)} className="w-60">
          <div className="px-2 py-1 text-xs text-muted">{me.email}</div>
          <WorkspaceList onOpen={(id) => { setWsMenu(false); router.push(`/w/${id}`); }} />
          <div className="my-1 border-t border-line" />
          <MenuItem onClick={() => { setWsMenu(false); router.push("/w?new=1"); }}>
            <Plus size={14} /> 새 워크스페이스
          </MenuItem>
          <MenuItem onClick={signOut}>
            <LogOut size={14} /> 로그아웃
          </MenuItem>
        </Popover>
      </div>

      <nav className="space-y-0.5 px-2">
        <NavButton icon={<Home size={16} />} label="홈" onClick={() => router.push(`/w/${workspace.id}`)} />
        <NavButton icon={<Search size={16} />} label="검색" hint="⌘K" onClick={() => ui.setSearchOpen(true)} />
        <NavButton icon={<MessageCircle size={16} />} label="메시지" badge={dm.unread} onClick={() => router.push(`/w/${workspace.id}/messages`)} />
        <NavButton icon={<LayoutTemplate size={16} />} label="템플릿" onClick={() => ui.setTemplatesOpen({ parentId: null })} />
        <NavButton icon={<Settings size={16} />} label="설정 및 멤버" onClick={() => router.push(`/w/${workspace.id}/settings`)} />
        <NavButton icon={<Trash2 size={16} />} label="휴지통" onClick={() => ui.setTrashOpen(true)} />
      </nav>

      <div className="scrollbar-thin mt-3 flex-1 overflow-y-auto px-2 pb-4">
        {favPages.length > 0 && (
          <Section title="즐겨찾기">
            {favPages.map((p) => (
              <TreeItem key={p.id} page={p} depth={0} childrenMap={children} expanded={expanded} toggle={toggle} onAdd={newPage} />
            ))}
          </Section>
        )}
        <Section
          title="페이지"
          action={canEdit ? (
            <button title="새 페이지" onClick={() => newPage(null)} className="rounded p-0.5 text-muted touch-show opacity-0 hover:bg-hover group-hover:opacity-100">
              <Plus size={14} />
            </button>
          ) : null}
        >
          <RootDropZone />
          {(children.get(null) ?? []).map((p) => (
            <TreeItem key={p.id} page={p} depth={0} childrenMap={children} expanded={expanded} toggle={toggle} onAdd={newPage} />
          ))}
          {canEdit && (
            <button onClick={() => newPage(null)} className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-muted hover:bg-hover">
              <Plus size={16} /> 새 페이지
            </button>
          )}
        </Section>
      </div>

      <div className="flex items-center gap-1 border-t border-line px-3 py-2">
        <span className="mr-1 text-xs text-muted">접속 중</span>
        <div className="flex -space-x-1.5">
          {online.slice(0, 8).map((u) => (
            <Avatar key={u.user_id} ring size={22} profile={{ display_name: u.name, avatar_color: u.color, email: "" }} />
          ))}
        </div>
      </div>
    </aside>
  );
}

function NavButton({ icon, label, hint, badge, onClick }: { icon: React.ReactNode; label: string; hint?: string; badge?: number; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-foreground/80 hover:bg-hover">
      <span className="text-muted">{icon}</span>
      {label}
      {hint && <span className="ml-auto text-xs text-muted">{hint}</span>}
      {!!badge && <span className="ml-auto rounded-full bg-red-500 px-1.5 text-[11px] font-semibold leading-[18px] text-white">{badge > 99 ? "99+" : badge}</span>}
    </button>
  );
}

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="group mb-3">
      <div className="flex items-center justify-between px-2 py-1 text-xs font-semibold text-muted">
        {title}
        {action}
      </div>
      {children}
    </div>
  );
}

const DRAG_MIME = "application/x-newtion-page";

function isDescendant(map: Map<string, PageMeta>, maybeChild: string, ancestor: string) {
  let cur = map.get(maybeChild);
  while (cur) {
    if (cur.id === ancestor) return true;
    cur = cur.parent_id ? map.get(cur.parent_id) : undefined;
  }
  return false;
}

function RootDropZone() {
  const { sb, canEdit, upsertPageLocal } = useWorkspace();
  const [over, setOver] = useState(false);
  if (!canEdit) return null;
  return (
    <div
      onDragOver={(e) => { if (e.dataTransfer.types.includes(DRAG_MIME)) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={async (e) => {
        setOver(false);
        const id = e.dataTransfer.getData(DRAG_MIME);
        if (!id) return;
        upsertPageLocal({ id, parent_id: null });
        await sb.from("pages").update({ parent_id: null }).eq("id", id);
      }}
      className={`h-1.5 rounded ${over ? "bg-accent/60" : ""}`}
    />
  );
}

function TreeItem({
  page, depth, childrenMap, expanded, toggle, onAdd,
}: {
  page: PageMeta;
  depth: number;
  childrenMap: Map<string | null, PageMeta[]>;
  expanded: Set<string>;
  toggle: (id: string, force?: boolean) => void;
  onAdd: (parentId: string | null) => void;
}) {
  const { sb, workspace, canEdit, pageMap, upsertPageLocal, toggleFavorite, favorites, online, me } = useWorkspace();
  const params = useParams<{ pageId?: string }>();
  const router = useRouter();
  const [menu, setMenu] = useState(false);
  const [dropOver, setDropOver] = useState(false);
  const kids = childrenMap.get(page.id) ?? [];
  const isOpen = expanded.has(page.id);
  const active = params.pageId === page.id;
  const viewers = online.filter((u) => u.page_id === page.id && u.user_id !== me.id);

  return (
    <div>
      <div
        draggable={canEdit}
        onDragStart={(e) => e.dataTransfer.setData(DRAG_MIME, page.id)}
        onDragOver={(e) => { if (canEdit && e.dataTransfer.types.includes(DRAG_MIME)) { e.preventDefault(); setDropOver(true); } }}
        onDragLeave={() => setDropOver(false)}
        onDrop={async (e) => {
          setDropOver(false);
          const id = e.dataTransfer.getData(DRAG_MIME);
          if (!id || id === page.id || isDescendant(pageMap, page.id, id)) return;
          upsertPageLocal({ id, parent_id: page.id });
          toggle(page.id, true);
          await sb.from("pages").update({ parent_id: page.id }).eq("id", id);
        }}
        onContextMenu={(e) => { e.preventDefault(); setMenu(true); }}
        className={`group/item relative flex items-center gap-1 rounded-md py-1 pr-1 ${active ? "bg-hover font-medium" : "hover:bg-hover"} ${dropOver ? "ring-2 ring-accent" : ""}`}
        style={{ paddingLeft: 4 + depth * 14 }}
      >
        <button onClick={() => toggle(page.id)} className="rounded p-0.5 text-muted hover:bg-hover">
          <ChevronRight size={14} className={`transition-transform ${isOpen ? "rotate-90" : ""} ${kids.length || page.kind === "doc" ? "" : "opacity-30"}`} />
        </button>
        <Link href={`/w/${workspace.id}/p/${page.id}`} className="flex min-w-0 flex-1 items-center gap-1.5">
          <span className="w-5 shrink-0 text-center">
            {page.icon ?? (page.kind === "database" ? <Table2 size={15} className="inline text-muted" /> : <FileText size={15} className="inline text-muted" />)}
          </span>
          <span className="truncate">{page.title || "제목 없음"}</span>
        </Link>
        {viewers.length > 0 && (
          <span className="flex -space-x-1">
            {viewers.slice(0, 3).map((v) => (
              <span key={v.user_id} title={v.name} className="h-2 w-2 rounded-full" style={{ background: v.color }} />
            ))}
          </span>
        )}
        <div className="flex items-center touch-show opacity-0 group-hover/item:opacity-100">
          <button onClick={() => setMenu(true)} className="rounded p-0.5 text-muted hover:bg-hover">
            <MoreHorizontal size={14} />
          </button>
          {canEdit && page.kind === "doc" && (
            <button title="하위 페이지 추가" onClick={() => onAdd(page.id)} className="rounded p-0.5 text-muted hover:bg-hover">
              <Plus size={14} />
            </button>
          )}
        </div>
        <Popover open={menu} onClose={() => setMenu(false)} align="right">
          <MenuItem onClick={() => { setMenu(false); askAboutPage(page.id); }}>
            <Sparkles size={14} /> 이 페이지에서 찾기/질문
          </MenuItem>
          <MenuItem onClick={() => { setMenu(false); void toggleFavorite(page.id); }}>
            <Star size={14} /> {favorites.has(page.id) ? "즐겨찾기 해제" : "즐겨찾기"}
          </MenuItem>
          {canEdit && (
            <MenuItem danger onClick={async () => {
              setMenu(false);
              upsertPageLocal({ id: page.id, archived_at: new Date().toISOString() });
              await setArchived(sb, page.id, true);
              if (active) router.push(`/w/${workspace.id}`);
            }}>
              <Trash2 size={14} /> 휴지통으로 이동
            </MenuItem>
          )}
        </Popover>
      </div>
      {isOpen && page.kind === "doc" && (
        <div>
          {kids.length === 0 ? (
            <div className="py-1 text-xs text-muted" style={{ paddingLeft: 30 + depth * 14 }}>하위 페이지 없음</div>
          ) : (
            kids.map((k) => (
              <TreeItem key={k.id} page={k} depth={depth + 1} childrenMap={childrenMap} expanded={expanded} toggle={toggle} onAdd={onAdd} />
            ))
          )}
        </div>
      )}
    </div>
  );
}

/**
 * My workspaces in my own order. Drag a row (mouse) or its grip (touch): the list reorders live
 * while dragging and the order is saved on release. Keyboard: ↑/↓ moves focus, Alt+↑/↓ moves the
 * focused workspace (saved per user), Enter opens it.
 */
function WorkspaceList({ onOpen }: { onOpen: (id: string) => void }) {
  const { workspaces, workspace, reorderWorkspaces } = useWorkspace();
  const [announce, setAnnounce] = useState("");
  const rows = useRef<Map<string, HTMLElement>>(new Map());
  const ids = workspaces.map((w) => w.id);
  // While dragging: the live order shown on screen (saved once the pointer is released).
  const [drag, setDrag] = useState<{ id: string; order: string[] } | null>(null);
  const shown = drag ? drag.order.map((id) => workspaces.find((w) => w.id === id)!).filter(Boolean) : workspaces;
  const shownIds = shown.map((w) => w.id);
  const focus = (id: string | undefined) => { if (id) requestAnimationFrame(() => rows.current.get(id)?.querySelector<HTMLElement>("[role=option]")?.focus()); };
  // React moves the row's DOM node when the order changes, which drops focus — restore it after render.
  const keepFocus = useRef<string | null>(null);
  const order = shownIds.join(",");
  useEffect(() => {
    if (keepFocus.current) { focus(keepFocus.current); keepFocus.current = null; }
  }, [order]);

  // Rows slide to their new place instead of jumping (FLIP).
  const tops = useRef<Map<string, number>>(new Map());
  useLayoutEffect(() => {
    rows.current.forEach((el, id) => {
      const top = el.getBoundingClientRect().top;
      const prev = tops.current.get(id);
      tops.current.set(id, top);
      if (prev == null || prev === top) return;
      el.style.transition = "none";
      el.style.transform = `translateY(${prev - top}px)`;
      requestAnimationFrame(() => { el.style.transition = "transform 120ms ease"; el.style.transform = ""; });
    });
  }, [order]);

  const move = (id: string, delta: number) => {
    const next = moveId(ids, id, delta);
    if (next === ids) return;
    keepFocus.current = id;
    void reorderWorkspaces(next);
    const w = workspaces.find((x) => x.id === id);
    setAnnounce(`${w?.name ?? ""} ${next.indexOf(id) + 1}번째로 이동`);
  };

  // Pointer drag. A press becomes a drag after a few pixels of movement; until then it's a click.
  const dragRef = useRef<{ id: string; startY: number; started: boolean; order: string[] } | null>(null);
  const swallowClick = useRef(false);
  const startPress = (e: React.PointerEvent, id: string) => {
    if (workspaces.length < 2 || (e.pointerType === "mouse" && e.button !== 0)) return;
    dragRef.current = { id, startY: e.clientY, started: false, order: ids };
    const onMove = (ev: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      if (!d.started) {
        if (Math.abs(ev.clientY - d.startY) < 4) return;
        d.started = true;
        setDrag({ id: d.id, order: d.order });
      }
      ev.preventDefault();
      // Where the dragged row goes: after every other row whose middle is above the pointer.
      const others = d.order.filter((x) => x !== d.id);
      const at = others.filter((x) => {
        const r = rows.current.get(x)?.getBoundingClientRect();
        return r ? r.top + r.height / 2 < ev.clientY : false;
      }).length;
      const next = [...others.slice(0, at), d.id, ...others.slice(at)];
      if (next.join(",") !== d.order.join(",")) { d.order = next; setDrag({ id: d.id, order: next }); }
    };
    const finish = (commit: boolean) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey, true);
      const d = dragRef.current;
      dragRef.current = null;
      setDrag(null);
      if (!d?.started) return;
      swallowClick.current = true; // the click that ends a drag doesn't open the workspace
      setTimeout(() => { swallowClick.current = false; }, 0);
      if (commit && d.order.join(",") !== ids.join(",")) {
        void reorderWorkspaces(d.order);
        const w = workspaces.find((x) => x.id === d.id);
        setAnnounce(`${w?.name ?? ""} ${d.order.indexOf(d.id) + 1}번째로 이동`);
      }
    };
    const onUp = () => finish(true);
    const onCancel = () => finish(false);
    const onKey = (ev: KeyboardEvent) => { if (ev.key === "Escape" && dragRef.current?.started) { ev.preventDefault(); ev.stopPropagation(); finish(false); } };
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey, true);
  };

  return (
    <div role="listbox" aria-label="워크스페이스 (끌거나 Alt+화살표로 순서 변경)" className={drag ? "select-none" : undefined}>
      {shown.map((w, i) => (
        <div key={w.id} role="presentation" data-ws-row={w.id}
          ref={(el) => { if (el) rows.current.set(w.id, el); else rows.current.delete(w.id); }}
          className={`nb-ws-row relative flex items-center rounded ${drag?.id === w.id ? "z-10 bg-hover shadow-md" : ""}`}>
          {workspaces.length > 1 && (
            // Touch: drag by this grip (a swipe elsewhere still scrolls). Mouse can drag the whole row.
            <span className="nb-ws-grip" aria-hidden onPointerDown={(e) => { e.stopPropagation(); startPress(e, w.id); }}>
              <GripVertical size={14} />
            </span>
          )}
          <button role="option" aria-selected={w.id === workspace.id}
            onPointerDown={(e) => { if (e.pointerType === "mouse") startPress(e, w.id); }}
            onClick={() => { if (!swallowClick.current) onOpen(w.id); }}
            onKeyDown={(e) => {
              if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
              e.preventDefault();
              const d = e.key === "ArrowUp" ? -1 : 1;
              if (e.altKey) move(w.id, d);
              else focus(shownIds[i + d]);
            }}
            className={`flex min-w-0 flex-1 items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-hover focus:bg-hover focus:outline-none ${drag ? "cursor-grabbing" : ""}`}>
            <span>{w.icon}</span>
            <span className="truncate">{w.name}</span>
            {w.id === workspace.id && <Check size={14} className="ml-auto shrink-0" />}
          </button>
        </div>
      ))}
      {workspaces.length > 1 && (
        <div className="px-2 pt-0.5 text-[11px] text-muted">
          <span className="nb-ws-hint-fine">끌어서 · Alt+↑↓로 순서 변경</span>
          <span className="nb-ws-hint-touch">⋮⋮ 손잡이를 끌어서 순서 변경</span>
        </div>
      )}
      <span className="sr-only" aria-live="polite">{announce}</span>
    </div>
  );
}
