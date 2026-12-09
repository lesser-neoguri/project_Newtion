"use client";

import { useSyncExternalStore } from "react";

/** AI actions the currently open page offers to the floating AI button. */
export interface PageAiTools {
  pageId: string;
  canEdit: boolean;
  /** Opens the "tidy whole document" bar. */
  openTidy: () => void;
  /** True when the editor has a non-empty text selection. */
  hasSelection: () => boolean;
  /** Attaches the current selection to the AI bar. Returns false if nothing is selected. */
  attachSelection: () => boolean;
  /** Inserts answer blocks after the cursor block (or at the end). Callers check canInsertAnswer first. */
  insertAnswer: (blocks: unknown[]) => boolean;
}

/** Opens the AI chat scoped to a page and its subpages ("이 페이지에서 찾기/질문"). */
export const ASK_PAGE_EVENT = "newtion:ask-page";
export function askAboutPage(pageId: string) {
  window.dispatchEvent(new CustomEvent(ASK_PAGE_EVENT, { detail: { pageId } }));
}

let tools: PageAiTools | null = null;
const listeners = new Set<() => void>();

export const aiHub = {
  set(t: PageAiTools | null) {
    tools = t;
    listeners.forEach((l) => l());
  },
  get: () => tools,
  subscribe(l: () => void) {
    listeners.add(l);
    return () => { listeners.delete(l); };
  },
};

export function usePageAiTools() {
  return useSyncExternalStore(aiHub.subscribe, aiHub.get, () => null);
}
