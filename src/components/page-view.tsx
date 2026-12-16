"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  ChevronRight, FileText, Gamepad2, History, ImageIcon, Link2, MessageSquare, MoreHorizontal, Smile, Star, Table2, Trash2,
  RotateCcw, LayoutTemplate,
} from "lucide-react";
import { useWorkspace } from "./workspace-context";
import { Avatar, EmojiPicker, MenuItem, Popover, Spinner } from "./ui";
import { DatabaseView } from "./database-view";
import { PropertyCell } from "./property-cell";
import { ProgressLog } from "./progress-log";
import { CommentsPanel } from "./comments";
import { TidyBar, TidyReview, useTidy } from "./tidy";
import { VersionPreview, useSnapshot, type PageVersion } from "./versions";
import { VersionMap, type Commit } from "./version-map";
import { BranchBanner, useBranching } from "./branching";
import { TocButton, TocDock, TocRail, useToc } from "./toc";
import { GameLinkDialog, GamePanel } from "./game-panel";
import { ReportPageContext } from "./report-viewer";
import { PdfPanel } from "./pdf-panel";
import { pdfHub, useOpenPdf } from "@/lib/pdf-hub";
import type { BlockNoteEditor } from "./editor";
import { aiHub } from "@/lib/ai-hub";
import { selectionToAttachment } from "@/lib/selection";
import { deleteForever, setArchived } from "@/lib/api";
import { COVERS, type DbSchema, type Page, type PageMeta, type PropValue, type PropOption } from "@/lib/types";

const CollaborativeEditor = dynamic(() => import("./editor"), { ssr: false, loading: () => <Spinner /> });

export function PageView({ pageId }: { pageId: string }) {
  const ws = useWorkspace();
  const { sb, me, workspace, canEdit, pageMap, pages, online, favorites, toggleFavorite, upsertPageLocal, setCurrentPage, memberMap } = ws;
  const router = useRouter();
  const [page, setPage] = useState<Page | null>(null);
  const [parentDb, setParentDb] = useState<Page | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [showComments, setShowComments] = useState(false);
  const [saveState, setSaveState] = useState<"saving" | "saved" | "error" | null>(null);
  const [menu, setMenu] = useState(false);
  const [iconPicker, setIconPicker] = useState(false);
  // Remember which document (main or a branch) the editor instance belongs to,
  // so a stale editor is never used after switching between them.
  const [edState, setEdState] = useState<{ ed: BlockNoteEditor | null; key: string }>({ ed: null, key: "" });
  const [showVersions, setShowVersions] = useState(false);
  const [previewVersion, setPreviewVersion] = useState<(PageVersion & { base?: PageVersion | null }) | null>(null);
  const [versionsReload, setVersionsReload] = useState(0);
  const [mapKey, setMapKey] = useState<string | null>(null);
  const [showGame, setShowGame] = useState(true);
  const openPdf = useOpenPdf();
  // A PDF belongs to the page it was opened from.
  useEffect(() => () => pdfHub.close(), [pageId]);
  const [linkingGame, setLinkingGame] = useState(false);
  const isDesktop = useIsDesktop();
  const branchParam = useSearchParams().get("branch");
  const edKey = branchParam ?? "main";
  const editor = edState.key === edKey ? edState.ed : null;
  const snapshot = useSnapshot(page, editor);
  const bumpVersions = useCallback(() => setVersionsReload((k) => k + 1), []);
  const br = useBranching(page, editor, bumpVersions);
  const mountedKey = br.branch?.id ?? "main"; // what the mounted editor actually shows
  const onEditor = useCallback((ed: BlockNoteEditor | null) => {
    // An unmounting editor reports null; only clear if it's still the one we hold.
    setEdState((prev) => (ed ? { ed, key: mountedKey } : prev.key === mountedKey ? { ed: null, key: mountedKey } : prev));
  }, [mountedKey]);
  const inBranch = !!br.branchId;
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);
  const toc = useToc(editor);
  const tidy = useTidy(editor, pageId, page?.title ?? "", (label) => {
    // On a branch, the branch's commits are the history; don't touch main.
    if (!inBranch) void snapshot("tidy", label).then(bumpVersions);
  });
  const { attach: tidyAttach, setOpen: setTidyOpen, setAttachment: setTidyAttachment } = tidy;
  const aiEditable = !!page && canEdit && !page.archived_at && page.kind !== "database" && (!inBranch || br.branchEditable);

  // Offer this page's AI actions to the floating AI button.
  useEffect(() => {
    if (!page || page.kind === "database") return;
    aiHub.set({
      pageId,
      canEdit: aiEditable,
      openTidy: () => { setTidyAttachment(null); setTidyOpen(true); },
      hasSelection: () => !!editor?.getSelection()?.blocks?.length,
      attachSelection: () => {
        const a = editor ? selectionToAttachment(editor) : null;
        if (!a) return false;
        tidyAttach(a);
        return true;
      },
      insertAnswer: (blocks) => {
        if (!editor || !aiEditable) return false;
        try {
          let ref: { id: string } | undefined;
          try { ref = editor.getTextCursorPosition()?.block; } catch { ref = undefined; }
          const doc = editor.document;
          ref ??= doc[doc.length - 1];
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          editor.insertBlocks(blocks as any, ref, "after");
          return true;
        } catch (e) {
          console.error("insert answer", e);
          return false;
        }
      },
    });
    return () => aiHub.set(null);
  }, [pageId, page?.kind, aiEditable, editor, tidyAttach, setTidyOpen, setTidyAttachment]); // eslint-disable-line react-hooks/exhaustive-deps

  // Load page
  useEffect(() => {
    let alive = true;
    setPage(null);
    setParentDb(null);
    setNotFound(false);
    (async () => {
      const { data } = await sb.from("pages").select("*").eq("id", pageId).maybeSingle();
      if (!alive) return;
      if (!data) return setNotFound(true);
      setPage(data as Page);
      if (data.kind === "row" && data.parent_id) {
        const { data: db } = await sb.from("pages").select("*").eq("id", data.parent_id).single();
        if (alive) setParentDb(db as Page);
      }
    })();
    setCurrentPage(pageId);
    return () => { alive = false; setCurrentPage(null); };
  }, [sb, pageId, setCurrentPage]);

  // Realtime updates for metadata (content syncs via Yjs)
  useEffect(() => {
    const ch = sb
      .channel(`page:${pageId}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "pages", filter: `id=eq.${pageId}` }, (p) => {
        const n = p.new as Page;
        setPage((prev) => prev && ({
          ...prev,
          title: n.updated_by === me.id ? prev.title : n.title,
          icon: n.icon, cover: n.cover, db_schema: n.db_schema, properties: n.properties,
          archived_at: n.archived_at, parent_id: n.parent_id, updated_at: n.updated_at, updated_by: n.updated_by, game_id: n.game_id,
        }));
      })
      .subscribe();
    return () => { void sb.removeChannel(ch); };
  }, [sb, pageId, me.id]);

  const patch = useCallback(async (fields: Partial<Page>) => {
    setPage((prev) => (prev ? { ...prev, ...fields } : prev));
    if ("title" in fields || "icon" in fields) upsertPageLocal({ id: pageId, ...(fields as Partial<PageMeta>) });
    const { error } = await sb.from("pages").update(fields).eq("id", pageId);
    if (error) console.error(error);
  }, [sb, pageId, upsertPageLocal]);

  // Debounced title save
  const titleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onTitle = (title: string) => {
    setPage((prev) => (prev ? { ...prev, title } : prev));
    upsertPageLocal({ id: pageId, title });
    if (titleTimer.current) clearTimeout(titleTimer.current);
    titleTimer.current = setTimeout(async () => {
      // Supabase builders are lazy: the request only runs when awaited.
      const { error } = await sb.from("pages").update({ title }).eq("id", pageId);
      if (error) console.error("title save failed", error);
    }, 400);
  };

  if (notFound) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 text-muted">
        <div className="text-4xl">🔍</div>
        페이지를 찾을 수 없거나 접근 권한이 없습니다.
        <Link href={`/w/${workspace.id}`} className="text-accent underline">홈으로</Link>
      </div>
    );
  }
  if (!page) return <Spinner />;

  // Breadcrumbs
  const crumbs: { id: string; title: string; icon: string | null }[] = [];
  let cur = page.parent_id ? pageMap.get(page.parent_id) : undefined;
  while (cur) {
    crumbs.unshift({ id: cur.id, title: cur.title, icon: cur.icon });
    cur = cur.parent_id ? pageMap.get(cur.parent_id) : undefined;
  }
  const viewers = online.filter((u) => u.page_id === pageId);
  const childPages = pages.filter((p) => p.parent_id === pageId);
  const mainEditable = canEdit && !page.archived_at;
  const editable = inBranch ? mainEditable && br.branchEditable : mainEditable;

  const loadVersion = async (c: Commit) => {
    const { data } = await sb.from("page_versions").select("content").eq("id", c.id).single();
    return { ...c, content: (data?.content as unknown[]) ?? [] } as PageVersion;
  };
  const loadVersionById = async (id: string) => {
    const { data } = await sb.from("page_versions")
      .select("id, title, content, source, label, edited_by, edited_at, saved_by, created_at")
      .eq("id", id).eq("page_id", pageId).maybeSingle();
    return (data as PageVersion | null) ?? null;
  };
  const restoreVersion = async (v: PageVersion) => {
    if (!editor) return;
    if (inBranch) {
      if (!confirm("이 버전 내용을 지금 브랜치에 불러올까요? 커밋하기 전까지는 브랜치 작업본만 바뀌어요.")) return;
    } else {
      if (!confirm("이 버전으로 메인을 복원할까요? 지금 문서는 버전으로 남아서 다시 되돌릴 수 있어요.")) return;
      await snapshot("restore", null);
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    editor.replaceBlocks(editor.document, v.content as any);
    if (!inBranch && v.title !== page.title) await patch({ title: v.title });
    setPreviewVersion(null);
    bumpVersions();
  };
  const lastEditor = page.updated_by ? memberMap.get(page.updated_by) : undefined;

  const schemaForRow: DbSchema | null = parentDb?.db_schema ?? null;
  const addRowOption = async (propId: string, opt: PropOption) => {
    if (!parentDb?.db_schema) return;
    const next: DbSchema = {
      ...parentDb.db_schema,
      properties: parentDb.db_schema.properties.map((p) => (p.id === propId ? { ...p, options: [...(p.options ?? []), opt] } : p)),
    };
    setParentDb({ ...parentDb, db_schema: next });
    await sb.from("pages").update({ db_schema: next }).eq("id", parentDb.id);
  };
  const setRowProp = async (key: string, value: PropValue) => {
    setPage((prev) => (prev ? { ...prev, properties: { ...prev.properties, [key]: value } } : prev));
    await sb.rpc("set_row_property", { p_page: pageId, p_key: key, p_value: value });
  };

  return (
    <div className="flex h-full">
      <div className="@container flex min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <header className="page-topbar flex h-11 shrink-0 items-center gap-1 pl-11 pr-2 text-sm md:gap-2 md:px-3">
          <nav className="flex min-w-0 flex-1 items-center gap-0.5 text-muted">
            {crumbs.map((c) => (
              <span key={c.id} className="hidden min-w-0 items-center gap-0.5 md:flex">
                <Link href={`/w/${workspace.id}/p/${c.id}`} className="truncate rounded px-1.5 py-0.5 hover:bg-hover">
                  {c.icon} {c.title || "제목 없음"}
                </Link>
                <ChevronRight size={12} className="shrink-0" />
              </span>
            ))}
            {parentDb && !crumbs.some((c) => c.id === parentDb.id) && (
              <span className="hidden min-w-0 items-center gap-0.5 md:flex">
                <Link href={`/w/${workspace.id}/p/${parentDb.id}`} className="truncate rounded px-1.5 py-0.5 hover:bg-hover">
                  {parentDb.icon} {parentDb.title}
                </Link>
                <ChevronRight size={12} className="shrink-0" />
              </span>
            )}
            <span className="truncate px-1.5 text-foreground">{page.icon} {page.title || "제목 없음"}</span>
          </nav>
          {saveState && editable && page.kind !== "database" && (
            <span className="text-xs text-muted">{saveState === "saving" ? "저장 중…" : saveState === "saved" ? "저장됨" : "저장 실패"}</span>
          )}
          {lastEditor && (
            <span className="hidden text-xs text-muted md:inline" title={new Date(page.updated_at).toLocaleString("ko-KR")}>
              {lastEditor.display_name}님이 편집
            </span>
          )}
          <div className="flex -space-x-1.5">
            {viewers.map((v) => (
              <Avatar key={v.user_id} ring size={24} profile={{ display_name: v.name, avatar_color: v.color, email: "" }} />
            ))}
          </div>
          {page.kind !== "database" && !tidy.reviewing && !previewVersion && <TocButton items={toc} scroller={scroller} />}
          {page.game_id && (
            <button title="게임" onClick={() => setShowGame((v) => !v)} className={`rounded p-1.5 hover:bg-hover ${showGame ? "bg-hover" : ""}`}>
              <Gamepad2 size={16} />
            </button>
          )}
          <button title="댓글" onClick={() => setShowComments((v) => !v)} className={`rounded p-1.5 hover:bg-hover ${showComments ? "bg-hover" : ""}`}>
            <MessageSquare size={16} />
          </button>
          <button title="즐겨찾기" onClick={() => toggleFavorite(pageId)} className="rounded p-1.5 hover:bg-hover">
            <Star size={16} className={favorites.has(pageId) ? "fill-yellow-400 text-yellow-400" : ""} />
          </button>
          <div className="relative">
            <button onClick={() => setMenu(true)} aria-label="페이지 메뉴" className="rounded p-1.5 hover:bg-hover"><MoreHorizontal size={16} /></button>
            <Popover open={menu} onClose={() => setMenu(false)} align="right">
              <MenuItem onClick={() => { void navigator.clipboard.writeText(window.location.href); setMenu(false); }}>
                <Link2 size={14} /> 링크 복사
              </MenuItem>
              {page.kind !== "database" && (
                <MenuItem onClick={() => { setMenu(false); setShowComments(false); setShowVersions(true); }}>
                  <History size={14} /> 버전 맵
                </MenuItem>
              )}
              {canEdit && page.kind === "doc" && (
                <MenuItem onClick={() => { setMenu(false); ws.ui.setTemplatesOpen({ parentId: pageId }); }}>
                  <LayoutTemplate size={14} /> 하위에 템플릿 추가
                </MenuItem>
              )}
              {canEdit && !page.archived_at && pageId !== workspace.home_page_id && (
                <MenuItem danger onClick={async () => {
                  setMenu(false);
                  await setArchived(sb, pageId, true);
                  upsertPageLocal({ id: pageId, archived_at: new Date().toISOString() });
                  router.push(parentDb ? `/w/${workspace.id}/p/${parentDb.id}` : `/w/${workspace.id}`);
                }}>
                  <Trash2 size={14} /> 휴지통으로 이동
                </MenuItem>
              )}
              {/* Game builds are a niche tool: only in workspaces where an owner turned game tools on
                  (설정 → 게임 개발 도구). Pages that already have a game keep their game button and panel. */}
              {ws.gameMode && editable && !inBranch && page.kind !== "database" && !page.game_id && (
                <>
                  <div className="my-1 border-t border-line" />
                  <div className="px-2 pb-0.5 pt-1 text-[11px] text-muted">게임 개발 도구</div>
                  <MenuItem onClick={() => { setMenu(false); setLinkingGame(true); }}>
                    <Gamepad2 size={14} /> 게임 붙이기 (웹 빌드)
                  </MenuItem>
                </>
              )}
            </Popover>
          </div>
        </header>

        {page.archived_at && (
          <div className="flex items-center justify-center gap-3 bg-red-500 px-4 py-2 text-sm text-white">
            이 페이지는 휴지통에 있습니다.
            {canEdit && (
              <>
                <button className="flex items-center gap-1 rounded border border-white/60 px-2 py-0.5 hover:bg-white/10" onClick={async () => {
                  await setArchived(sb, pageId, false);
                  setPage({ ...page, archived_at: null });
                }}><RotateCcw size={12} /> 복원</button>
                <button className="rounded border border-white/60 px-2 py-0.5 hover:bg-white/10" onClick={async () => {
                  if (!confirm("영구 삭제할까요?")) return;
                  await deleteForever(sb, pageId);
                  router.push(`/w/${workspace.id}`);
                }}>영구 삭제</button>
              </>
            )}
          </div>
        )}

        {page.game_id && showGame && !isDesktop && (
          <GamePanel gameId={page.game_id} canEdit={mainEditable} variant="top" onClose={() => setShowGame(false)} onUnlink={() => void patch({ game_id: null })} />
        )}
        <div ref={setScroller} className="page-scroller scrollbar-thin flex-1 overflow-y-auto">
          {page.kind !== "database" && !tidy.reviewing && !previewVersion && <TocRail items={toc} scroller={scroller} />}
          {page.kind !== "database" && !tidy.reviewing && !previewVersion && !showVersions && <TocDock items={toc} scroller={scroller} />}
          {/* Cover */}
          {page.cover && (
            <div className="group relative h-32 w-full md:h-48" style={{ background: page.cover }}>
              {editable && (
                <div className="absolute bottom-2 right-4 flex gap-1 touch-show opacity-0 group-hover:opacity-100">
                  <button onClick={() => patch({ cover: COVERS[(COVERS.indexOf(page.cover!) + 1) % COVERS.length] })}
                    className="rounded bg-background/80 px-2 py-1 text-xs hover:bg-background">커버 변경</button>
                  <button onClick={() => patch({ cover: null })} className="rounded bg-background/80 px-2 py-1 text-xs hover:bg-background">제거</button>
                </div>
              )}
            </div>
          )}

          <div className={`mx-auto px-4 md:px-12 ${page.kind === "database" || tidy.reviewing ? "max-w-6xl" : "max-w-3xl"}`}>
            {/* Icon */}
            <div className={`group relative ${page.cover ? "-mt-8 md:-mt-10" : "pt-6 md:pt-16"}`}>
              {page.icon && (
                <button disabled={!editable} onClick={() => setIconPicker(true)} className="rounded-lg text-6xl leading-none hover:bg-hover md:text-7xl">
                  {page.icon}
                </button>
              )}
              <div className={`flex gap-1 pt-2 text-sm text-muted touch-show opacity-0 transition group-hover:opacity-100 ${editable ? "" : "hidden"}`}>
                {!page.icon && (
                  <button onClick={() => setIconPicker(true)} className="flex items-center gap-1 rounded px-2 py-1 hover:bg-hover"><Smile size={14} /> 아이콘 추가</button>
                )}
                {!page.cover && (
                  <button onClick={() => patch({ cover: COVERS[Math.floor(Math.random() * COVERS.length)] })} className="flex items-center gap-1 rounded px-2 py-1 hover:bg-hover"><ImageIcon size={14} /> 커버 추가</button>
                )}
              </div>
              <Popover open={iconPicker} onClose={() => setIconPicker(false)}>
                <EmojiPicker
                  onPick={(e) => { void patch({ icon: e }); setIconPicker(false); }}
                  onRemove={page.icon ? () => { void patch({ icon: null }); setIconPicker(false); } : undefined}
                />
              </Popover>
            </div>

            {inBranch && (
              <BranchBanner b={br} ownerName={br.branch ? memberMap.get(br.branch.owner_id)?.display_name ?? "?" : ""} />
            )}

            {/* Title */}
            <TitleArea value={inBranch ? br.branch?.title ?? page.title : page.title} editable={editable && !inBranch} onChange={onTitle}
              onEnter={() => focusBodyStart(editor)} />

            {/* Row properties */}
            {page.kind === "row" && schemaForRow && (
              <div className="mb-4 space-y-0.5 border-b border-line pb-4">
                {schemaForRow.properties.map((p) => (
                  <div key={p.id} className="flex items-start text-sm">
                    <div className="w-28 shrink-0 truncate px-2 py-1.5 text-muted md:w-40">{p.name}</div>
                    <div className="min-w-0 flex-1">
                      <PropertyCell prop={p} value={page.properties[p.id]} members={ws.members} canEdit={editable}
                        onAddOption={addRowOption} onChange={(v) => setRowProp(p.id, v)} />
                    </div>
                  </div>
                ))}
              </div>
            )}
            {page.kind === "row" && schemaForRow?.progressLog && !inBranch && (
              <ProgressLog rowId={pageId} workspaceId={page.workspace_id} schema={schemaForRow} canEdit={editable} />
            )}

            {page.kind === "database" ? (
              page.db_schema ? (
                <DatabaseView
                  pageId={pageId}
                  schema={page.db_schema}
                  onSchemaChange={(s) => void patch({ db_schema: s })}
                />
              ) : null
            ) : (
              <>
                {/* Editor stays mounted while reviewing so Apply can write through it. */}
                <div className={tidy.reviewing || previewVersion ? "hidden" : ""}>
                {inBranch && !br.branch ? <Spinner /> : (
                <ReportPageContext.Provider value={inBranch || saveState === "saving" || saveState === "error" ? null : pageId}>
                <CollaborativeEditor
                  key={br.branch?.id ?? "main"}
                  sb={sb}
                  pageId={pageId}
                  branchId={br.branch?.id}
                  workspaceId={workspace.id}
                  initialYdoc={br.branch ? br.branch.ydoc : page.ydoc}
                  initialContent={br.branch ? br.branch.content : page.content}
                  me={me}
                  editable={editable}
                  onSaveState={setSaveState}
                  onEditor={onEditor}
                  onAskAI={tidy.attach}
                />
                </ReportPageContext.Provider>
                )}
                {page.kind === "doc" && !inBranch && (
                  <SubPages editor={editor} childPages={childPages} canEdit={editable} />
                )}
                </div>
                {tidy.reviewing && <TidyReview tidy={tidy} />}
                {previewVersion && !tidy.reviewing && (
                  <VersionPreview
                    version={previewVersion}
                    base={previewVersion.base}
                    editor={editor}
                    currentTitle={page.title}
                    canEdit={editable}
                    onClose={() => setPreviewVersion(null)}
                    onRestore={() => restoreVersion(previewVersion)}
                  />
                )}
              </>
            )}
          </div>
        </div>
        {editable && page.kind !== "database" && <TidyBar tidy={tidy} />}
      </div>
      {openPdf && !showComments && !showVersions && <PdfPanel variant={isDesktop ? "side" : "sheet"} />}
      {page.game_id && showGame && isDesktop && !showComments && !showVersions && (
        <GamePanel gameId={page.game_id} canEdit={mainEditable} variant="side" onClose={() => setShowGame(false)} onUnlink={() => void patch({ game_id: null })} />
      )}
      {linkingGame && (
        <GameLinkDialog
          pageTitle={page.title}
          onClose={() => setLinkingGame(false)}
          onLink={async (gameId) => { await patch({ game_id: gameId }); setShowGame(true); setLinkingGame(false); }}
        />
      )}
      {showComments && <CommentsPanel pageId={pageId} onClose={() => setShowComments(false)} />}
      {showVersions && !showComments && (
        <VersionMap
          pageId={pageId}
          canEdit={mainEditable}
          currentBranchId={br.branchId}
          reloadKey={versionsReload}
          selectedKey={mapKey}
          onSelect={(s) => setMapKey(s ? (s.kind === "commit" ? s.commit.id : `head:${s.branch?.id ?? "main"}`) : null)}
          onPreview={async (c) => {
            setPreviewVersion(await loadVersion(c));
            // Phones: the map covers the screen, so close it to show the comparison.
            if (window.matchMedia("(max-width: 767px)").matches) setShowVersions(false);
          }}
          onComparePrev={async (c, prevId) => {
            const [v, base] = await Promise.all([loadVersion(c), loadVersionById(prevId)]);
            if (!base) { alert("직전 버전을 불러올 수 없어요."); return; }
            setPreviewVersion({ ...v, base });
            if (window.matchMedia("(max-width: 767px)").matches) setShowVersions(false);
          }}
          onFork={(from) => { setPreviewVersion(null); void br.fork(from); }}
          onRestore={async (c) => { await restoreVersion(await loadVersion(c)); }}
          onOpenBranch={(b) => { setPreviewVersion(null); br.openBranch(b); }}
          onMerge={(b) => { setPreviewVersion(null); void br.merge(b); }}
          onCloseBranch={(b) => void br.closeBranch(b)}
          onSaveNow={async () => {
            const name = prompt("버전 이름 (비워 두면 이름 없이 저장)", "");
            if (name === null) return;
            await snapshot("manual", name.trim() || null);
            bumpVersions();
          }}
          onClose={() => { setShowVersions(false); setPreviewVersion(null); setMapKey(null); }}
        />
      )}
    </div>
  );
}

function useIsDesktop() {
  const [desk, setDesk] = useState(() => typeof window !== "undefined" && window.matchMedia("(min-width: 768px)").matches);
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 768px)");
    const on = () => setDesk(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return desk;
}

function TitleArea({ value, editable, onChange, onEnter }: { value: string; editable: boolean; onChange: (v: string) => void; onEnter?: () => void }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el) { el.style.height = "auto"; el.style.height = el.scrollHeight + "px"; }
  }, [value]);
  return (
    <textarea
      ref={ref}
      rows={1}
      readOnly={!editable}
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\n/g, ""))}
      onKeyDown={(e) => {
        if (e.key !== "Enter") return;
        e.preventDefault(); // titles are one line
        // Korean/Japanese IME: Enter that confirms a composition must not leave the title.
        if (e.nativeEvent.isComposing || e.keyCode === 229) return;
        if (!e.shiftKey) onEnter?.();
      }}
      aria-label="페이지 제목"
      placeholder="제목 없음"
      className="page-title mb-2 mt-3 w-full resize-none overflow-hidden bg-transparent text-3xl font-bold leading-tight outline-none md:text-4xl placeholder:text-foreground/20"
    />
  );
}

/** Page ids placed in the body with page-link blocks (live). */
function useEmbeddedPages(editor: BlockNoteEditor | null) {
  const [ids, setIds] = useState<Set<string> | null>(null);
  useEffect(() => {
    if (!editor) return;
    const scan = () => {
      const out = new Set<string>();
      const walk = (blocks: { type: string; props?: { data?: string }; children?: unknown[] }[]) => blocks.forEach((b) => {
        if (b.type === "pageLink") { try { const id = JSON.parse(b.props?.data || "{}").pageId; if (id) out.add(id); } catch {} }
        // A page grid of this page's children shows all of them.
        if (b.type === "pageGrid") { try { const parent = JSON.parse(b.props?.data || "{}").parent; if (parent) out.add(`grid:${parent}`); } catch {} }
        if (b.children?.length) walk(b.children as never);
      });
      walk(editor.document as never);
      setIds((prev) => (prev && prev.size === out.size && [...out].every((x) => prev.has(x)) ? prev : out));
    };
    scan();
    return editor.onChange(scan);
  }, [editor]);
  return editor ? ids : null;
}

/** Subpages belong in the body. This only lists children that aren't placed there yet (older pages,
 *  pages made from the sidebar), with a one-tap way to put them in. Hidden once everything is in the body. */
function SubPages({ editor, childPages, canEdit }: { editor: BlockNoteEditor | null; childPages: PageMeta[]; canEdit: boolean }) {
  const { workspace } = useWorkspace();
  const embedded = useEmbeddedPages(editor);
  if (!embedded) return null;
  const loose = childPages.filter((c) => !embedded.has(c.id) && !embedded.has(`grid:${c.parent_id}`));
  if (!loose.length) return null;
  const place = (ids: string[]) => {
    if (!editor) return;
    const last = editor.document[editor.document.length - 1];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    editor.insertBlocks(ids.map((id) => ({ type: "pageLink", props: { data: JSON.stringify({ pageId: id }) } })) as any, last, "after");
  };
  return (
    <div className="mb-24 mt-2 border-t border-line pt-3">
      <div className="mb-1 flex items-center gap-2 text-xs text-muted">
        본문에 없는 하위 페이지
        {canEdit && (
          <button className="rounded px-1.5 py-0.5 hover:bg-hover" onClick={() => place(loose.map((c) => c.id))}>모두 본문에 넣기</button>
        )}
      </div>
      <div className="grid gap-1 sm:grid-cols-2">
        {loose.map((c) => (
          <div key={c.id} className="group flex items-center gap-1 rounded-md hover:bg-hover">
            <Link href={`/w/${workspace.id}/p/${c.id}`} className="flex min-w-0 flex-1 items-center gap-2 px-2 py-1.5">
              {c.icon ?? (c.kind === "database" ? <Table2 size={16} className="text-muted" /> : <FileText size={16} className="text-muted" />)}
              <span className="truncate underline decoration-line underline-offset-4">{c.title || "제목 없음"}</span>
            </Link>
            {canEdit && (
              <button className="shrink-0 px-2 text-xs text-muted opacity-100 hover:text-foreground md:opacity-0 md:group-hover:opacity-100"
                onClick={() => place([c.id])}>본문에 넣기</button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Put the caret at the first place you can type in the body. If the body starts with a block you
 * can't type into (calendar, page grid, image, table…), an empty paragraph is added above it.
 */
export function focusBodyStart(editor: BlockNoteEditor | null) {
  if (!editor || !editor.isEditable) return;
  const first = editor.document[0];
  let targetId = first?.id;
  if (!first || !Array.isArray(first.content)) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    targetId = editor.insertBlocks([{ type: "paragraph" } as any], first, "before")[0].id;
  }
  editor.setTextCursorPosition(targetId, "start");
  editor.focus();
}
