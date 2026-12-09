"use client";

import { useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { FileText, RotateCcw, Search, Sparkles, Table2, Trash2 } from "lucide-react";
import { usePageAiTools } from "@/lib/ai-hub";
import { INSERT_REASON, answerToBlocks } from "@/lib/ai-answer";
import { useAnswerScope } from "@/lib/use-answer-scope";
import { useWorkspace } from "./workspace-context";
import { Modal } from "./ui";
import { TEMPLATES, type Template } from "@/lib/templates";
import { deleteForever, instantiateTemplate, setArchived } from "@/lib/api";
import type { PageMeta } from "@/lib/types";
import { makeSnippet, pageIdFromPath, type SearchHit, type SearchScope } from "@/lib/search";

export function Dialogs() {
  return (
    <>
      <SearchDialog />
      <TemplatesDialog />
      <TrashDialog />
    </>
  );
}

function PageIcon({ p }: { p: Pick<PageMeta, "icon" | "kind"> }) {
  if (p.icon) return <span className="w-5 text-center">{p.icon}</span>;
  return p.kind === "database" ? <Table2 size={16} className="text-muted" /> : <FileText size={16} className="text-muted" />;
}

type ResultItem = Pick<PageMeta, "id" | "workspace_id" | "kind" | "title" | "icon"> & {
  workspace_name?: string; snippet?: string | null; match?: "title" | "content";
};

function SearchDialog() {
  const { sb, workspace, pages, ui } = useWorkspace();
  const router = useRouter();
  const pathname = usePathname();
  const [q, setQ] = useState("");
  const [scope, setScope] = useState<SearchScope>("workspace");
  const [results, setResults] = useState<ResultItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [sel, setSel] = useState(0);

  // "이 페이지 아래" is offered when the search was opened on a page of this workspace.
  const currentPage = useMemo(() => {
    const id = pageIdFromPath(pathname);
    return id ? pages.find((p) => p.id === id) ?? null : null;
  }, [pathname, pages]);
  const effectiveScope: SearchScope = scope === "page" && !currentPage ? "workspace" : scope;

  useEffect(() => {
    if (!ui.searchOpen) return;
    const term = q.trim();
    if (!term) {
      setLoading(false);
      setResults(effectiveScope === "workspace"
        ? [...pages].sort((a, b) => b.updated_at.localeCompare(a.updated_at)).slice(0, 10)
        : []);
      return;
    }
    let stale = false;
    setLoading(true);
    const t = setTimeout(async () => {
      const { data } = await sb.rpc("search_pages", {
        p_query: term.slice(0, 100),
        p_workspace: effectiveScope === "workspace" ? workspace.id : null,
        p_root: effectiveScope === "page" ? currentPage?.id ?? null : null,
        p_limit: 30,
      });
      if (stale) return;
      setResults(((data ?? []) as SearchHit[]).map((h) => ({ ...h, kind: h.kind as PageMeta["kind"] })));
      setSel(0);
      setLoading(false);
    }, 180);
    return () => { stale = true; clearTimeout(t); };
  }, [q, ui.searchOpen, sb, workspace.id, pages, effectiveScope, currentPage]);

  // Optional AI answer over the results: off by default, asked per question, reset on close.
  const tools = usePageAiTools();
  const [aiOn, setAiOn] = useState(false);
  const [ai, setAi] = useState<{ q: string; answer?: string; error?: string; sources?: { id: string; workspace_id: string; title: string }[]; inserted?: boolean } | null>(null);
  const askAi = async () => {
    const term = q.trim();
    if (!term) return;
    setAi({ q: term });
    try {
      const res = await fetch("/api/search-ai", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: term, scope: effectiveScope, workspaceId: workspace.id, rootId: effectiveScope === "page" ? currentPage?.id : null }),
      });
      const j = await res.json().catch(() => ({}));
      setAi(res.ok ? { q: term, answer: j.answer, sources: j.sources ?? [] } : { q: term, error: j.error ?? "AI 답변을 받지 못했어요." });
    } catch {
      setAi({ q: term, error: "네트워크 오류가 발생했어요." });
    }
  };
  const close = () => { ui.setSearchOpen(false); setQ(""); setScope("workspace"); setAiOn(false); setAi(null); };
  const go = (p: ResultItem) => { close(); router.push(`/w/${p.workspace_id}/p/${p.id}`); };
  const scopes: { id: SearchScope; label: string }[] = [
    { id: "workspace", label: "이 워크스페이스" },
    { id: "all", label: "모든 워크스페이스" },
    ...(currentPage ? [{ id: "page" as const, label: `이 페이지 아래: ${currentPage.title || "제목 없음"}` }] : []),
  ];
  const placeholder = effectiveScope === "all" ? "내가 속한 모든 워크스페이스에서 검색…"
    : effectiveScope === "page" ? `“${currentPage?.title || "제목 없음"}”와 하위 페이지에서 검색…`
    : `${workspace.name}에서 검색…`;

  return (
    <Modal open={ui.searchOpen} onClose={close}>
      <div className="flex items-center gap-2 border-b border-line px-4 py-3">
        <Search size={18} className="text-muted" />
        <input
          autoFocus
          value={q}
          aria-label="검색어"
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setSel((s) => Math.min(s + 1, results.length - 1)); }
            if (e.key === "ArrowUp") { e.preventDefault(); setSel((s) => Math.max(s - 1, 0)); }
            if (e.key === "Enter" && !e.nativeEvent.isComposing && results[sel]) go(results[sel]);
            if (e.key === "Tab" && !e.shiftKey && scopes.length > 1) {
              e.preventDefault();
              const i = scopes.findIndex((s) => s.id === effectiveScope);
              setScope(scopes[(i + 1) % scopes.length].id);
            }
          }}
          placeholder={placeholder}
          className="min-w-0 flex-1 bg-transparent outline-none"
        />
      </div>
      <div role="radiogroup" aria-label="검색 범위" className="flex flex-wrap gap-1 border-b border-line px-3 py-2">
        {scopes.map((s) => (
          <button key={s.id} role="radio" aria-checked={effectiveScope === s.id} onClick={() => setScope(s.id)}
            className={`max-w-full truncate rounded-full border px-2.5 py-0.5 text-xs ${effectiveScope === s.id ? "border-accent bg-accent/10 text-foreground" : "border-line text-muted hover:bg-hover"}`}>
            {s.label}
          </button>
        ))}
        <span className="ml-auto hidden self-center text-[11px] text-muted md:inline">Tab: 범위 바꾸기</span>
      </div>
      <div className="border-b border-line px-3 py-2 text-xs" data-search-ai>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={aiOn} onChange={(e) => { setAiOn(e.target.checked); setAi(null); }} aria-label="AI 답변 사용" />
          <Sparkles size={13} className="text-accent" /> AI 답변 (선택)
          {aiOn && (
            <button data-search-ai-ask disabled={!q.trim() || (!!ai && !ai.answer && !ai.error)} onClick={askAi}
              className="ml-auto rounded-md bg-accent px-2 py-0.5 text-white disabled:opacity-40">
              {ai && !ai.answer && !ai.error ? "답변 만드는 중…" : "AI에게 묻기"}
            </button>
          )}
        </label>
        {aiOn && !ai && (
          <p className="mt-1 text-muted" data-search-ai-notice>
            “AI에게 묻기”를 누르면 이 범위에서 검색된 페이지(최대 8개)의 본문이 답변 생성을 위해 Anthropic(Claude)으로 전송돼요. 내가 열 수 있는 페이지만 보내고, 질문·답변은 저장하지 않아요.
          </p>
        )}
        {ai?.error && <p className="mt-1 text-red-500">{ai.error}</p>}
        {ai?.answer && (
          <div className="mt-2 rounded-md bg-hover p-2 text-sm" data-search-ai-answer>
            <div className="whitespace-pre-wrap break-words">{ai.answer}</div>
            {!!ai.sources?.length && <div className="mt-1 text-[11px] text-muted">근거: {ai.sources.map((x) => x.title).join(", ")}</div>}
            <div className="mt-1 text-[11px]">
              <SearchAnswerInsert workspaceId={workspace.id} pageId={tools?.pageId ?? null} canEdit={!!tools?.canEdit} sources={ai.sources ?? []}
                inserted={!!ai.inserted}
                onInsert={() => { if (tools?.insertAnswer(answerToBlocks(ai.answer!, ai.q, (ai.sources ?? []).map((x) => x.title)))) setAi({ ...ai, inserted: true }); }} />
            </div>
          </div>
        )}
      </div>
      <div className="max-h-96 overflow-y-auto p-2" data-search-results aria-busy={loading}>
        {!q && effectiveScope === "workspace" && <div className="px-2 py-1 text-xs text-muted">최근 페이지</div>}
        {!q && effectiveScope !== "workspace" && <div className="px-2 py-6 text-center text-sm text-muted">제목과 본문에서 찾을 단어를 입력하세요</div>}
        {q && loading && results.length === 0 && <div className="px-2 py-6 text-center text-sm text-muted">찾는 중…</div>}
        {q && !loading && results.length === 0 && <div className="px-2 py-6 text-center text-sm text-muted">결과가 없습니다</div>}
        {results.map((p, i) => {
          const snip = p.match === "content" && p.snippet ? makeSnippet(p.snippet, q) : null;
          return (
            <button key={p.id} onClick={() => go(p)} onMouseEnter={() => setSel(i)} data-result={p.id}
              className={`flex w-full items-start gap-2 rounded-md px-2 py-2 text-left text-sm ${i === sel ? "bg-hover" : ""}`}>
              <span className="mt-0.5"><PageIcon p={p} /></span>
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-2">
                  <span className="truncate">{p.title || "제목 없음"}</span>
                  {p.kind === "row" && <span className="shrink-0 text-xs text-muted">데이터베이스 항목</span>}
                  {effectiveScope === "all" && p.workspace_name && (
                    <span className="ml-auto shrink-0 truncate text-xs text-muted" data-ws>{p.workspace_name}</span>
                  )}
                </span>
                {snip && (
                  <span className="mt-0.5 block truncate text-xs text-muted" data-snippet>
                    {snip.before}<mark className="rounded bg-yellow-200/70 px-0.5 text-foreground dark:bg-yellow-500/30">{snip.hit}</mark>{snip.after}
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>
    </Modal>
  );
}

export function TemplateGallery({ parentId, onDone, compact }: { parentId: string | null; onDone?: () => void; compact?: boolean }) {
  const { sb, me, workspace, canEdit, upsertPageLocal, gameMode } = useWorkspace();
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  // Game-dev templates only where an owner turned game tools on; general templates first.
  const list = useMemo(() => TEMPLATES.filter((t) => gameMode || t.category === "기본")
    .sort((a, b) => Number(a.category !== "기본") - Number(b.category !== "기본")), [gameMode]);
  const [selected, setSelected] = useState<Template>(list[0]);
  const categories = useMemo(() => [...new Set(list.map((t) => t.category))], [list]);

  async function use(t: Template) {
    if (!canEdit) return;
    setBusy(t.id);
    try {
      const root = await instantiateTemplate(sb, workspace.id, me.id, parentId, t.page);
      upsertPageLocal(root);
      onDone?.();
      router.push(`/w/${workspace.id}/p/${root.id}`);
    } catch (e) {
      alert((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  if (compact) {
    return (
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {list.map((t) => (
          <button key={t.id} disabled={!!busy || !canEdit} onClick={() => use(t)}
            className="rounded-lg border border-line p-4 text-left transition hover:bg-hover disabled:opacity-60">
            <div className="flex items-center gap-2 font-semibold">
              <span className="text-xl">{t.page.icon}</span>
              {t.name}
            </div>
            <p className="mt-1 text-xs text-muted">{busy === t.id ? "생성 중…" : t.description}</p>
          </button>
        ))}
      </div>
    );
  }

  return (
    <div className="flex h-[75dvh] flex-col md:h-[70vh] md:flex-row">
      <div className="max-h-44 shrink-0 overflow-y-auto border-b border-line p-2 md:max-h-none md:w-64 md:border-b-0 md:border-r">
        {categories.map((c) => (
          <div key={c} className="mb-3">
            <div className="px-2 py-1 text-xs font-semibold text-muted">{c}</div>
            {list.filter((t) => t.category === c).map((t) => (
              <button key={t.id} onClick={() => setSelected(t)}
                className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm ${selected.id === t.id ? "bg-hover font-medium" : "hover:bg-hover"}`}>
                <span>{t.page.icon}</span>
                <span className="truncate">{t.name}</span>
              </button>
            ))}
          </div>
        ))}
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto p-4 md:p-6">
        <div className="text-4xl">{selected.page.icon}</div>
        <h2 className="mt-2 text-2xl font-bold">{selected.name}</h2>
        <p className="mt-2 text-muted">{selected.description}</p>
        <TemplateOutline page={selected.page} />
        <div className="mt-auto pt-6">
          <button disabled={!!busy || !canEdit} onClick={() => use(selected)}
            className="rounded-md bg-accent px-4 py-2 font-semibold text-white disabled:opacity-60">
            {busy ? "생성 중…" : canEdit ? "이 템플릿 사용하기" : "뷰어는 페이지를 만들 수 없습니다"}
          </button>
        </div>
      </div>
    </div>
  );
}

function TemplateOutline({ page }: { page: Template["page"] }) {
  const items: string[] = [];
  if (page.kind === "database" && page.schema) {
    items.push(`속성: ${page.schema.properties.map((p) => p.name).join(", ")}`);
    items.push(`뷰: ${page.schema.views.map((v) => `${v.name}(${v.type === "board" ? "보드" : "표"})`).join(", ")}`);
    if (page.rows?.length) items.push(`예시 항목 ${page.rows.length}개`);
  }
  return (
    <div className="mt-4 space-y-1 text-sm">
      {items.map((i) => <div key={i} className="text-muted">• {i}</div>)}
      {page.children?.length ? (
        <div className="mt-3 rounded-lg border border-line p-3">
          <div className="mb-1 text-xs font-semibold text-muted">포함된 페이지</div>
          {page.children.map((c) => (
            <div key={c.title} className="py-0.5">{c.icon} {c.title}</div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function TemplatesDialog() {
  const { ui } = useWorkspace();
  return (
    <Modal wide open={!!ui.templatesOpen} onClose={() => ui.setTemplatesOpen(null)}>
      {ui.templatesOpen && <TemplateGallery parentId={ui.templatesOpen.parentId} onDone={() => ui.setTemplatesOpen(null)} />}
    </Modal>
  );
}

function TrashDialog() {
  const { sb, workspace, ui, canEdit, upsertPageLocal } = useWorkspace();
  const [items, setItems] = useState<PageMeta[]>([]);

  const load = async () => {
    const { data } = await sb
      .from("pages")
      .select("id, workspace_id, parent_id, kind, title, icon, position, archived_at, updated_at")
      .eq("workspace_id", workspace.id)
      .not("archived_at", "is", null)
      .order("archived_at", { ascending: false });
    const all = (data ?? []) as PageMeta[];
    const archivedIds = new Set(all.map((p) => p.id));
    // Show only the top of each archived subtree
    setItems(all.filter((p) => !p.parent_id || !archivedIds.has(p.parent_id)));
  };

  useEffect(() => {
    if (ui.trashOpen) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ui.trashOpen]);

  return (
    <Modal open={ui.trashOpen} onClose={() => ui.setTrashOpen(false)}>
      <div className="border-b border-line px-4 py-3 font-semibold">🗑️ 휴지통</div>
      <div className="max-h-96 overflow-y-auto p-2">
        {items.length === 0 && <div className="py-8 text-center text-sm text-muted">휴지통이 비어 있습니다</div>}
        {items.map((p) => (
          <div key={p.id} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-hover">
            <PageIcon p={p} />
            <span className="truncate">{p.title || "제목 없음"}</span>
            {canEdit && (
              <span className="ml-auto flex gap-1">
                <button title="복원" className="rounded p-1 hover:bg-hover" onClick={async () => {
                  await setArchived(sb, p.id, false);
                  upsertPageLocal({ ...p, archived_at: null });
                  // children of a restored page come back through realtime / next load
                  void load();
                }}>
                  <RotateCcw size={14} />
                </button>
                <button title="영구 삭제" className="rounded p-1 text-red-500 hover:bg-hover" onClick={async () => {
                  if (!confirm("영구 삭제하면 되돌릴 수 없습니다. 계속할까요?")) return;
                  await deleteForever(sb, p.id);
                  void load();
                }}>
                  <Trash2 size={14} />
                </button>
              </span>
            )}
          </div>
        ))}
      </div>
    </Modal>
  );
}

/** "현재 페이지에 넣기" only once it's proven that everyone who reads the page can read every source. */
function SearchAnswerInsert({ workspaceId, pageId, canEdit, sources, inserted, onInsert }: {
  workspaceId: string; pageId: string | null; canEdit: boolean; sources: { id: string; workspace_id: string }[]; inserted: boolean; onInsert: () => void;
}) {
  const check = useAnswerScope({
    workspaceId, pageId, canEdit, enabled: !inserted,
    sourceWorkspaceIds: [...new Set(sources.map((x) => x.workspace_id))], sourcePageIds: sources.map((x) => x.id),
  });
  if (inserted) return <span className="text-muted" data-answer-inserted>현재 페이지에 넣었어요</span>;
  if (check.ok === null) return <span className="text-muted" data-answer-checking>이 페이지를 읽는 사람의 범위를 확인하는 중…</span>;
  if (check.ok) {
    return (
      <button data-answer-insert className="rounded border border-line bg-background px-2 py-0.5 hover:bg-background/70" onClick={onInsert}>
        현재 페이지에 넣기
      </button>
    );
  }
  if (check.reason === "no-page") return null;
  return <span className="text-muted" data-answer-private={check.reason}>나에게만 보이는 미리보기 · {INSERT_REASON[check.reason]}</span>;
}
