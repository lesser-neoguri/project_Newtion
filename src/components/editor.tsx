"use client";

import "@blocknote/core/fonts/inter.css";
import "@blocknote/mantine/style.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import * as Y from "yjs";
import { useRouter } from "next/navigation";
import {
  FormattingToolbar,
  FormattingToolbarController,
  SuggestionMenuController,
  MobileFormattingToolbarController,
  SideMenuController,
  getFormattingToolbarItems,
  useBlockNoteEditor,
  useComponentsContext,
  useCreateBlockNote,
} from "@blocknote/react";
import { ImagePlus, Paperclip, Sparkles } from "lucide-react";
import { BlockNoteView } from "@blocknote/mantine";
import { withCollaboration, YjsThreadStore } from "@blocknote/core/yjs";
import { CommentsExtension, DefaultThreadStoreAuth } from "@blocknote/core/comments";
import { useWorkspace } from "./workspace-context";
import { newtionSchema, slashItems } from "./blocks/schema";
import { ShortcutHints } from "./shortcut-hints";
import { LiveSideMenu, TouchBlockGrip } from "./live-block-drag";
import { ko } from "@blocknote/core/locales";
import { BlockNoteEditor, type PartialBlock } from "@blocknote/core";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SupabaseYProvider, fromB64, toB64 } from "@/lib/yjs-supabase";
import { createPage, uploadFile } from "@/lib/api";
import { selectionToAttachment, type SelectionAttachment } from "@/lib/selection";
import type { Profile } from "@/lib/types";
import { BLOCK_CONFIGS } from "@/lib/blocks/shared";

interface Props {
  sb: SupabaseClient;
  pageId: string;
  workspaceId: string;
  initialYdoc: string | null;
  initialContent: unknown[];
  me: Profile;
  editable: boolean;
  onSaveState?: (s: "saving" | "saved" | "error") => void;
  /** Receives the editor instance once mounted (null on unmount). */
  onEditor?: (editor: BlockNoteEditor | null) => void;
  /** Called when the user sends the current selection to the AI. */
  onAskAI?: (attachment: SelectionAttachment) => void;
  /** Edit a branch's working copy instead of the page (own realtime room, saved to page_branches). */
  branchId?: string;
}

/** True on phones/tablets (touch as the main input). */
export function useCoarsePointer() {
  const [coarse, setCoarse] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(pointer: coarse)");
    setCoarse(mq.matches);
    const fn = (e: MediaQueryListEvent) => setCoarse(e.matches);
    mq.addEventListener("change", fn);
    return () => mq.removeEventListener("change", fn);
  }, []);
  return coarse;
}

/** Toolbar button: attach the selected blocks to the AI bar. */
function AskAIButton({ onAsk }: { onAsk: (a: SelectionAttachment) => void }) {
  const editor = useBlockNoteEditor();
  const Components = useComponentsContext();
  if (!Components) return null;
  return (
    <Components.FormattingToolbar.Button
      mainTooltip="선택한 부분을 AI에게 보내기"
      label="AI에게"
      onClick={() => {
        const a = selectionToAttachment(editor as unknown as BlockNoteEditor, true);
        if (a) onAsk(a);
      }}
    >
      <span className="flex items-center gap-1 px-0.5 text-[13px] font-medium">
        <Sparkles size={14} /> AI
      </span>
    </Components.FormattingToolbar.Button>
  );
}

/** Block type for an uploaded file: media get players/previews, everything else a file block. */
const blockTypeFor = (f: File) =>
  f.type.startsWith("image/") ? "image" : f.type.startsWith("video/") ? "video" : f.type.startsWith("audio/") ? "audio" : "file";

const MAX_UPLOAD_MB = 50;

/** Toolbar button: pick files and insert them below the current block. */
function InsertFilesButton({ kind }: { kind: "image" | "file" }) {
  const editor = useBlockNoteEditor();
  const Components = useComponentsContext();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  if (!Components) return null;

  const onFiles = async (files: File[]) => {
    if (!files.length || !editor.uploadFile) return;
    const tooBig = files.filter((f) => f.size > MAX_UPLOAD_MB * 1024 * 1024);
    if (tooBig.length) alert(`${MAX_UPLOAD_MB}MB보다 큰 파일은 올릴 수 없어요:\n${tooBig.map((f) => `${f.name} (${(f.size / 1048576).toFixed(1)}MB)`).join("\n")}`);
    files = files.filter((f) => !tooBig.includes(f));
    if (!files.length) return;
    setBusy(true);
    try {
      let anchor = editor.getTextCursorPosition().block;
      for (const file of files) {
        // Insert a placeholder right away, then point it at the uploaded file.
        const placeholder = { type: blockTypeFor(file), props: { name: file.name } } as never;
        const empty = Array.isArray(anchor.content) && anchor.content.length === 0 && anchor.type === "paragraph";
        const [block] = empty ? editor.replaceBlocks([anchor], [placeholder]).insertedBlocks : editor.insertBlocks([placeholder], anchor, "after");
        try {
          const url = await editor.uploadFile(file, block.id);
          editor.updateBlock(block, { props: { url: typeof url === "string" ? url : "", name: file.name } } as never);
        } catch (e) {
          editor.removeBlocks([block]);
          alert(`업로드 실패: ${file.name}\n${e instanceof Error ? e.message : ""}`);
        }
        anchor = editor.getBlock(block.id) ?? anchor;
      }
      // Leave an empty line underneath so typing can continue.
      const next = editor.getNextBlock(anchor);
      if (!next) editor.insertBlocks([{ type: "paragraph" }], anchor, "after");
      const target = editor.getNextBlock(anchor);
      if (target) editor.setTextCursorPosition(target, "start");
    } finally {
      setBusy(false);
    }
  };

  const image = kind === "image";
  return (
    <>
      <input
        ref={input}
        type="file"
        accept={image ? "image/*" : undefined}
        multiple
        hidden
        onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; void onFiles(f); }}
      />
      <Components.FormattingToolbar.Button
        mainTooltip={image ? "이미지 넣기 (붙여넣기·끌어다 놓기도 돼요)" : `파일 첨부 (최대 ${MAX_UPLOAD_MB}MB · 끌어다 놓기도 돼요)`}
        label={image ? "이미지" : "파일"}
        isDisabled={busy}
        // Keep the editor focused so the toolbar (and phone keyboard) don't jump.
        onClick={() => input.current?.click()}
      >
        <span className="flex items-center gap-1 px-0.5 text-[13px]">
          {image ? <ImagePlus size={15} /> : <Paperclip size={15} />}{busy ? "…" : ""}
        </span>
      </Components.FormattingToolbar.Button>
    </>
  );
}

/** Read-only access to comment threads. */
class ViewerThreadAuth extends DefaultThreadStoreAuth {
  constructor(userId: string) { super(userId, "comment"); }
  canCreateThread() { return false; }
  canAddComment() { return false; }
  canResolveThread() { return false; }
  canUnresolveThread() { return false; }
  canAddReaction() { return false; }
  canDeleteReaction() { return false; }
}

/** A small round avatar (initial on the member's color) as a data URL, for comment threads. */
function avatarDataUrl(name: string, color: string) {
  const ch = [...name.trim()][0]?.toUpperCase() ?? "?";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="32" fill="${color}"/><text x="32" y="42" font-family="sans-serif" font-size="28" font-weight="600" fill="#fff" text-anchor="middle">${ch.replace(/[<&"]/g, "")}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

/** The formatting toolbar, except on Newtion's own blocks (they have their own controls). */
function TextToolbar({ children }: { children: React.ReactNode }) {
  const editor = useBlockNoteEditor();
  const type = editor.getTextCursorPosition().block.type as string;
  if (OWN_BLOCKS.has(type)) return null;
  return <FormattingToolbar>{children}</FormattingToolbar>;
}
// Every Newtion block without text inside (sheet, PDF, voice, calendars…). Selecting one whole
// (e.g. after a page's first load) must not float a text toolbar over its own buttons.
const OWN_BLOCKS = new Set(Object.values(BLOCK_CONFIGS).filter((c) => c.content === "none").map((c) => c.type as string));

export type { BlockNoteEditor };
export type { SelectionAttachment } from "@/lib/selection";

/** Sets up the Y.Doc + realtime provider for a page, then renders the editor. */
export default function CollaborativeEditor(props: Props) {
  const [session, setSession] = useState<{ doc: Y.Doc; provider: SupabaseYProvider } | null>(null);

  useEffect(() => {
    const doc = new Y.Doc();
    if (props.initialYdoc) {
      try {
        Y.applyUpdate(doc, fromB64(props.initialYdoc));
      } catch (e) {
        console.error("Failed to load stored ydoc", e);
      }
    }
    const room = props.branchId ? `branch:${props.branchId}` : props.pageId;
    const provider = new SupabaseYProvider(props.sb, room, doc, props.me.id);
    setSession({ doc, provider });
    return () => {
      provider.destroy();
      doc.destroy();
      setSession(null);
    };
    // Re-create only when switching pages
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.pageId, props.branchId]);

  if (!session) return null;
  return <EditorInner key={props.branchId ?? props.pageId} {...props} doc={session.doc} provider={session.provider} />;
}

/** True when a document has no blocks, or only empty paragraphs. */
function isEmptyDoc(blocks: unknown[] | null | undefined) {
  if (!blocks?.length) return true;
  return blocks.every((b) => {
    const blk = b as { type?: string; content?: unknown; children?: unknown[] };
    const noText =
      blk.content == null ||
      blk.content === "" ||
      (Array.isArray(blk.content) && blk.content.length === 0);
    return blk.type === "paragraph" && noText && !blk.children?.length;
  });
}

function useColorScheme() {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    setDark(mq.matches);
    const fn = (e: MediaQueryListEvent) => setDark(e.matches);
    mq.addEventListener("change", fn);
    return () => mq.removeEventListener("change", fn);
  }, []);
  return dark ? "dark" : "light";
}

/**
 * Links: a tap/click on a link to another Newtion page opens that page (phones would otherwise just
 * put the caret in the link). On phones, outside links open in a new tab. Selecting text still works.
 */
function useEditorLinks(editor: { domElement?: HTMLElement | null } | null, coarse: boolean) {
  const router = useRouter();
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      const root = editor?.domElement;
      if (!root) return;
      if (e.button !== 0 || e.shiftKey || e.altKey) return;
      // File attachment card → download it (the URL carries the real file name).
      const card = (e.target as HTMLElement | null)?.closest?.(".bn-file-name-with-icon") as HTMLElement | null;
      const fileBlock = card?.closest('.bn-block-content[data-content-type="file"]') as HTMLElement | null;
      if (card && fileBlock && root.contains(card) && fileBlock.dataset.url) {
        e.preventDefault();
        e.stopPropagation();
        const link = document.createElement("a");
        link.href = fileBlock.dataset.url;
        link.rel = "noopener";
        link.target = "_blank";
        link.click();
        return;
      }
      const a = (e.target as HTMLElement | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!a || !root.contains(a)) return;
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed) return; // the user is selecting text
      let url: URL;
      try { url = new URL(a.getAttribute("href") ?? "", window.location.href); } catch { return; }
      const internal = url.origin === window.location.origin || /(^|\.)project-newtion\.vercel\.app$/.test(url.hostname);
      if (internal && url.pathname.startsWith("/w/")) {
        e.preventDefault();
        e.stopPropagation();
        (document.activeElement as HTMLElement | null)?.blur?.(); // close the phone keyboard
        if (e.metaKey || e.ctrlKey) window.open(url.pathname + url.search + url.hash, "_blank");
        else router.push(url.pathname + url.search + url.hash);
      } else if (coarse && /^https?:$/.test(url.protocol)) {
        e.preventDefault();
        e.stopPropagation();
        (document.activeElement as HTMLElement | null)?.blur?.();
        window.open(url.href, "_blank", "noopener");
      }
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [editor, router, coarse]);
}

const DICTIONARY = {
  ...ko,
  placeholders: { ...ko.placeholders, emptyDocument: "'/'를 입력해 명령어 사용", default: "'/'를 입력해 명령어 사용" },
};

/** True when the shared Y.Doc holds no text: no blocks, or only empty paragraphs (like isEmptyDoc). */
function isEmptyFragment(node: Y.XmlFragment | Y.XmlElement): boolean {
  return node.toArray().every((c) => {
    if (c instanceof Y.XmlText) return c.length === 0;
    if (c instanceof Y.XmlElement && ["blockGroup", "blockContainer", "paragraph"].includes(c.nodeName)) return isEmptyFragment(c);
    return false;
  });
}

/**
 * A page saved as JSON only (made through the API / MCP: `content` set, `ydoc` null) gets its live
 * document from the first editor who opens it. Until then, viewers see the saved JSON here: a
 * separate, read-only editor with no Y.Doc, provider or saving, so nothing is written anywhere.
 */
function SavedContentView({ content, theme, coarse }: { content: unknown[]; theme: "light" | "dark"; coarse: boolean }) {
  // Content the schema can't load (unknown block types…) leaves the page blank, as before, instead of crashing it.
  const editor = useMemo(() => {
    try {
      return BlockNoteEditor.create({ schema: newtionSchema, dictionary: DICTIONARY, initialContent: content as PartialBlock[] });
    } catch (e) {
      console.warn("saved content could not be shown", e);
      return null;
    }
    // Only the content the page was loaded with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEditorLinks(editor, coarse);
  if (!editor) return null;
  return (
    <div data-saved-content-view="">
      <BlockNoteView
        editor={editor}
        editable={false}
        theme={theme}
        formattingToolbar={false}
        slashMenu={false}
        sideMenu={false}
        className="min-h-[40vh] pb-32 md:-mx-[54px]"
      />
    </div>
  );
}

function EditorInner({
  sb, pageId, workspaceId, initialContent, me, editable, onSaveState, onEditor, onAskAI, branchId, doc, provider,
}: Props & { doc: Y.Doc; provider: SupabaseYProvider }) {
  const theme = useColorScheme();
  const coarse = useCoarsePointer();
  const fragment = doc.getXmlFragment("document-store");
  const { members, role, upsertPageLocal, workspace, gameMode } = useWorkspace();
  const gridParent = workspace.home_page_id === pageId ? "root" : pageId;
  // "/페이지": a new child page placed where the cursor is (not on branches: the child would outlive the branch).
  const pageCtx = useMemo(() => (editable && !branchId ? {
    gridParent,
    game: gameMode,
    newSubpage: async () => {
      try {
        const p = await createPage(sb, { workspaceId, userId: me.id, parentId: pageId });
        upsertPageLocal(p);
        return p.id;
      } catch { return null; }
    },
    mainCalendar: async () => {
      const { data, error } = await sb.rpc("ensure_main_calendar");
      if (error || !data) { alert(`메인 캘린더를 준비하지 못했어요${error ? `: ${error.message}` : ""}`); return null; }
      return { ref: data as string, owner: me.id };
    },
  } : { game: gameMode }), [editable, branchId, sb, workspaceId, me.id, pageId, upsertPageLocal, gridParent, gameMode]);

  // Comments on selected text: threads live in the same Y.Doc (map "threads"), so they sync live
  // and are saved with the page. Viewers can read threads but not write (they can't save the page).
  const membersRef = useRef(members);
  membersRef.current = members;
  const comments = useMemo(() => {
    const auth = role === "viewer" ? new ViewerThreadAuth(me.id) : new DefaultThreadStoreAuth(me.id, "editor");
    return CommentsExtension({
      threadStore: new YjsThreadStore(me.id, doc.getMap("threads"), auth),
      resolveUsers: async (ids: string[]) => ids.map((id) => {
        const p = membersRef.current.find((m) => m.user_id === id)?.profile;
        const name = p?.display_name || p?.email || "알 수 없음";
        return { id, username: name, avatarUrl: avatarDataUrl(name, p?.avatar_color ?? "#9ca3af") };
      }),
    });
  }, [doc, me.id, role]);

  const editor = useCreateBlockNote(
    withCollaboration({
      dictionary: DICTIONARY,
      schema: newtionSchema,
      uploadFile: (file: File) => uploadFile(sb, workspaceId, file),
      extensions: [comments],
      collaboration: {
        fragment,
        provider,
        user: { id: me.id, name: me.display_name || me.email, color: me.avatar_color },
        showCursorLabels: "activity",
      },
    }),
    [doc, provider],
  );

  useEffect(() => {
    onEditor?.(editor as unknown as BlockNoteEditor);
    return () => onEditor?.(null);
  }, [editor, onEditor]);

  // Seed a page that has JSON content (e.g. from a template) but an empty Yjs doc.
  // y-prosemirror creates one empty paragraph on mount, so check for "empty", not length 0.
  // Only editors seed (it writes the shared doc); viewers get SavedContentView below instead.
  useEffect(() => {
    if (!editable || isEmptyDoc(initialContent)) return;
    provider.onSynced(() => {
      if (isEmptyDoc(editor.document)) {
        editor.replaceBlocks(editor.document, initialContent as PartialBlock[]);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [provider]);

  // Viewers: while the live doc is empty but the page has saved JSON, show that JSON read-only.
  // The live editor and provider keep syncing underneath and take over as soon as content arrives
  // (an editor opened the page and seeded it).
  const hasSaved = !isEmptyDoc(initialContent);
  const [liveEmpty, setLiveEmpty] = useState(() => isEmptyFragment(fragment));
  useEffect(() => {
    if (editable || !hasSaved) return;
    const check = () => setLiveEmpty(isEmptyFragment(fragment));
    check();
    fragment.observeDeep(check);
    return () => fragment.unobserveDeep(check);
  }, [fragment, editable, hasSaved]);
  const showSaved = !editable && hasSaved && liveEmpty;

  // Persist: debounce local changes into pages.ydoc + pages.content
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirty = useRef(false);
  const lastSaved = useRef<string | null>(null);
  useEffect(() => {
    if (!editable) return;

    const table = branchId ? "page_branches" : "pages";
    const rowId = branchId ?? pageId;
    const save = async () => {
      if (!dirty.current) return;
      dirty.current = false;
      onSaveState?.("saving");
      // Never overwrite edits saved by someone else (another tab, an AI tool) that this tab missed live:
      // if the stored state changed since our last save, merge it in first. Yjs merges never lose edits.
      try {
        const { data: meta } = await sb.from(table).select("updated_at").eq("id", rowId).single();
        if (meta && meta.updated_at !== lastSaved.current) {
          const { data: row } = await sb.from(table).select("ydoc").eq("id", rowId).single();
          if (row?.ydoc) Y.applyUpdate(doc, fromB64(row.ydoc), provider); // origin = provider: not re-sent, not re-marked dirty
        }
      } catch (e) {
        console.warn("merge before save failed", e);
      }
      const { data: saved, error } = await sb
        .from(table)
        .update({ ydoc: toB64(Y.encodeStateAsUpdate(doc)), content: editor.document })
        .eq("id", rowId)
        .select("updated_at")
        .single();
      if (saved) lastSaved.current = saved.updated_at;
      onSaveState?.(error ? "error" : "saved");
      if (error) dirty.current = true;
    };

    const onUpdate = (_u: Uint8Array, origin: unknown) => {
      if (origin === provider) return; // remote edits are saved by their author
      dirty.current = true;
      onSaveState?.("saving");
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(save, 1000);
    };
    doc.on("update", onUpdate);
    return () => {
      doc.off("update", onUpdate);
      if (timer.current) clearTimeout(timer.current);
      void save();
    };
  }, [doc, provider, editor, editable, sb, pageId, branchId, onSaveState]);

  // Phones: keep the caret / selection above the docked toolbar while the keyboard is open.
  useEffect(() => {
    if (!coarse) return;
    const view = editor.prosemirrorView;
    if (!view) return;
    // ProseMirror's own scroll-into-view (typing, Enter) leaves room for the toolbar too.
    view.setProps({
      scrollMargin: { top: 64, bottom: 140, left: 0, right: 0 },
      scrollThreshold: { top: 64, bottom: 140, left: 0, right: 0 },
    });

    let timer: ReturnType<typeof setTimeout> | undefined;
    const keepVisible = () => {
      const vv = window.visualViewport;
      if (!vv || window.innerHeight - vv.height * vv.scale < 150) return; // keyboard closed
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount || !view.dom.contains(sel.focusNode)) return;
      // Measure where the selection ends (the caret / the handle the user is moving).
      const range = document.createRange();
      range.setStart(sel.focusNode!, sel.focusOffset);
      range.collapse(true);
      let rect = range.getBoundingClientRect();
      if (!rect.height) {
        const el = (sel.focusNode instanceof Element ? sel.focusNode : sel.focusNode?.parentElement) as Element | null;
        if (!el) return;
        rect = el.getBoundingClientRect();
      }
      const scroller = view.dom.closest(".overflow-y-auto") as HTMLElement | null;
      if (!scroller) return;
      const box = scroller.getBoundingClientRect();
      const bar = document.querySelector(".bn-mobile-formatting-toolbar")?.getBoundingClientRect().height ?? 48;
      const top = Math.max(box.top, vv.offsetTop) + 12;
      const bottom = Math.min(box.bottom, vv.offsetTop + vv.height) - bar - 16;
      if (rect.bottom > bottom) scroller.scrollBy({ top: rect.bottom - bottom, behavior: "smooth" });
      else if (rect.top < top) scroller.scrollBy({ top: rect.top - top, behavior: "smooth" });
    };
    const schedule = (delay = 120) => {
      clearTimeout(timer);
      timer = setTimeout(keepVisible, delay);
    };
    const unsubscribe = editor.onSelectionChange(() => schedule());
    const onResize = () => schedule(250); // keyboard opening / closing
    window.visualViewport?.addEventListener("resize", onResize);
    return () => {
      clearTimeout(timer);
      unsubscribe();
      window.visualViewport?.removeEventListener("resize", onResize);
    };
  }, [coarse, editor]);

  useEditorLinks(editor, coarse);

  const toolbar = useCallback(
    () => (
      <TextToolbar>
        {[
          ...(editable && onAskAI ? [<AskAIButton key="ask-ai" onAsk={onAskAI} />] : []),
          ...(editable ? [<InsertFilesButton key="image" kind="image" />, <InsertFilesButton key="file" kind="file" />] : []),
          ...getFormattingToolbarItems(),
        ]}
      </TextToolbar>
    ),
    [editable, onAskAI],
  );

  if (showSaved) return <SavedContentView content={initialContent} theme={theme} coarse={coarse} />;

  return (
    <BlockNoteView
      editor={editor}
      editable={editable}
      theme={theme}
      formattingToolbar={false}
      slashMenu={false}
      sideMenu={false}
      className="min-h-[40vh] pb-32 md:-mx-[54px]"
    >
      <SuggestionMenuController triggerCharacter="/" getItems={(q) => slashItems(editor, q, pageCtx)} />
      {/* Touch screens: no hover side menu (easy to hit by accident, crowds narrow pages); a grip on the tapped block instead. */}
      {!coarse && <SideMenuController sideMenu={LiveSideMenu} />}
      {coarse && editable && <TouchBlockGrip />}
      {!coarse && editable && <ShortcutHints />}
      {coarse ? (
        // Phones: always dock the toolbar above the keyboard instead of floating over the selection.
        <MobileFormattingToolbarController formattingToolbar={toolbar} />
      ) : (
        <FormattingToolbarController formattingToolbar={toolbar} />
      )}
    </BlockNoteView>
  );
}
