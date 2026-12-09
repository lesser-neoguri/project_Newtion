"use client";

import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { ICON_BANK, asCustomIcon, recentIcons, rememberIcon, searchIcons } from "@/lib/icon-bank";
import { OPTION_COLORS, type OptionColor, type Profile } from "@/lib/types";

export function useClickOutside(ref: RefObject<HTMLElement | null>, onOutside: () => void, active = true) {
  useEffect(() => {
    if (!active) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onOutside();
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onOutside();
    document.addEventListener("mousedown", handler);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", handler);
      document.removeEventListener("keydown", esc);
    };
  }, [ref, onOutside, active]);
}

export function Popover({
  open,
  onClose,
  children,
  className = "",
  align = "left",
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  align?: "left" | "right";
}) {
  const ref = useRef<HTMLDivElement>(null);
  useClickOutside(ref, onClose, open);
  if (!open) return null;
  return (
    <div
      ref={ref}
      className={`absolute top-full z-50 mt-1 min-w-48 max-w-[calc(100vw-1.5rem)] rounded-lg border border-line bg-background p-1 shadow-xl ${
        align === "right" ? "right-0" : "left-0"
      } ${className}`}
    >
      {children}
    </div>
  );
}

export function MenuItem({
  onClick,
  children,
  danger,
}: {
  onClick: () => void;
  children: ReactNode;
  danger?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-hover ${
        danger ? "text-red-500" : ""
      }`}
    >
      {children}
    </button>
  );
}

export function Modal({ open, onClose, children, wide }: { open: boolean; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  useClickOutside(ref, onClose, open);
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-[100] flex items-start justify-center bg-black/40 px-3 pt-[6vh] md:px-4 md:pt-[10vh]">
      <div
        ref={ref}
        className={`max-h-[80vh] w-full overflow-hidden rounded-xl border border-line bg-background shadow-2xl ${
          wide ? "max-w-4xl" : "max-w-xl"
        }`}
      >
        {children}
      </div>
    </div>
  );
}

export function Avatar({ profile, size = 24, ring }: { profile?: Pick<Profile, "display_name" | "avatar_color" | "email">; size?: number; ring?: boolean }) {
  const name = profile?.display_name || profile?.email || "?";
  return (
    <span
      title={name}
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-semibold text-white ${ring ? "ring-2 ring-background" : ""}`}
      style={{ width: size, height: size, fontSize: size * 0.45, background: profile?.avatar_color ?? "#999" }}
    >
      {name.slice(0, 1).toUpperCase()}
    </span>
  );
}

export function Tag({ name, color }: { name: string; color: OptionColor }) {
  return (
    <span className={`inline-block max-w-full truncate rounded px-1.5 py-0.5 text-xs leading-4 ${OPTION_COLORS[color]}`}>
      {name}
    </span>
  );
}

/**
 * Icon picker: search the Korean/English word bank first (local, instant), recent icons, categories, or paste
 * any emoji. Only when the bank has nothing for the query can the user ask the AI for suggestions.
 */
export function EmojiPicker({ onPick, onRemove }: { onPick: (e: string) => void; onRemove?: () => void }) {
  const [q, setQ] = useState("");
  const [cat, setCat] = useState(ICON_BANK[0].id);
  const [recent] = useState(recentIcons);
  const [ai, setAi] = useState<{ q: string; list: string[] | null; error?: string } | null>(null);
  const custom = asCustomIcon(q);
  const found = q.trim() ? searchIcons(q) : null;
  const shown = found ?? ICON_BANK.find((c) => c.id === cat)!.items.map(([e]) => e);
  const pick = (e: string) => { rememberIcon(e); onPick(e); };
  const aiForQ = ai && ai.q === q.trim() ? ai : null;
  const askAI = async () => {
    const query = q.trim();
    setAi({ q: query, list: null });
    try {
      const r = await fetch("/api/icon-suggest", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ q: query }) });
      const j = await r.json();
      setAi({ q: query, list: r.ok ? j.emojis ?? [] : [], error: r.ok ? undefined : j.error ?? "추천하지 못했어요." });
    } catch {
      setAi({ q: query, list: [], error: "추천하지 못했어요." });
    }
  };
  return (
    <div className="w-[min(22rem,calc(100vw-2rem))] p-1.5">
      <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="검색 (예: 일정, 예산, bug) 또는 이모지 붙여넣기"
        aria-label="아이콘 검색"
        onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { const first = custom ?? shown[0]; if (first) pick(first); } }}
        className="mb-1.5 w-full rounded-md border border-line bg-transparent px-2 py-1 text-sm outline-none focus:border-accent" />
      {!q.trim() && (
        <div className="mb-1 flex flex-wrap gap-0.5" role="tablist" aria-label="아이콘 분류">
          {ICON_BANK.map((c) => (
            <button key={c.id} role="tab" aria-selected={cat === c.id} onClick={() => setCat(c.id)}
              className={`rounded px-1.5 py-0.5 text-xs ${cat === c.id ? "bg-hover font-medium" : "text-muted hover:bg-hover"}`}>{c.label}</button>
          ))}
        </div>
      )}
      {!q.trim() && recent.length > 0 && (
        <>
          <div className="px-0.5 text-[11px] text-muted">최근</div>
          <div className="mb-1 grid grid-cols-8 gap-0.5 border-b border-line pb-1">
            {recent.map((e) => <button key={"r" + e} onClick={() => pick(e)} className="rounded p-1 text-xl hover:bg-hover">{e}</button>)}
          </div>
        </>
      )}
      {custom && !shown.includes(custom) && (
        <button onClick={() => pick(custom)} className="mb-1 flex w-full items-center gap-2 rounded px-2 py-1 text-sm hover:bg-hover">
          <span className="text-xl">{custom}</span> 이 이모지 사용
        </button>
      )}
      <div className="grid max-h-64 grid-cols-8 gap-0.5 overflow-y-auto">
        {shown.map((e) => (
          <button key={e} onClick={() => pick(e)} className="rounded p-1 text-xl hover:bg-hover" aria-label={e}>{e}</button>
        ))}
      </div>
      {found && !found.length && !custom && (
        <div className="px-1 py-2 text-xs text-muted">
          <p>사전에 맞는 아이콘이 없어요. 다른 말로 찾거나 이모지를 붙여 넣으세요.</p>
          {!aiForQ && (
            <button onClick={askAI} className="mt-1.5 rounded-md border border-line px-2 py-1 text-xs text-foreground hover:bg-hover">✨ AI에게 추천받기</button>
          )}
          {aiForQ && aiForQ.list === null && <p className="mt-1.5">AI가 고르는 중…</p>}
          {aiForQ?.error && <p className="mt-1.5 text-red-500">{aiForQ.error}</p>}
          {aiForQ?.list && aiForQ.list.length > 0 && (
            <div className="mt-1.5" aria-label="AI 추천 아이콘">
              <div className="mb-0.5 text-[11px]">AI 추천</div>
              <div className="grid grid-cols-8 gap-0.5">
                {aiForQ.list.map((e) => <button key={"ai" + e} onClick={() => pick(e)} className="rounded p-1 text-xl text-foreground hover:bg-hover" aria-label={e}>{e}</button>)}
              </div>
            </div>
          )}
        </div>
      )}
      {onRemove && (
        <button onClick={onRemove} className="mt-1 w-full rounded px-2 py-1 text-left text-sm text-muted hover:bg-hover">
          아이콘 제거
        </button>
      )}
    </div>
  );
}

export function Spinner() {
  return (
    <div className="flex h-full min-h-40 items-center justify-center text-muted">
      <div className="h-5 w-5 animate-spin rounded-full border-2 border-current border-t-transparent" />
    </div>
  );
}
