"use client";

import { useSyncExternalStore } from "react";

/** Which PDF the side panel shows (one at a time, per tab). */
export type OpenPdf = { path: string; name: string; page: number; nonce: number };

let open: OpenPdf | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export const pdfHub = {
  open(p: { path: string; name: string; page?: number }) { open = { path: p.path, name: p.name, page: p.page ?? 1, nonce: Date.now() }; emit(); },
  close() { open = null; emit(); },
  get: () => open,
  subscribe(f: () => void) { subs.add(f); return () => { subs.delete(f); }; },
};

export function useOpenPdf() {
  return useSyncExternalStore(pdfHub.subscribe, pdfHub.get, () => null);
}
