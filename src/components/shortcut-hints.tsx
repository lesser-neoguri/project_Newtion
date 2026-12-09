"use client";

import { useEffect, useState } from "react";

/**
 * Hold Shift (alone, ~0.35s) while the selection toolbar is open → a panel lists the keyboard
 * shortcuts that the editor really binds (BlockNote 0.57 / Tiptap). Any other key hides it, so
 * Shift+Arrow selection never flashes the panel.
 *
 * Only shortcuts verified in the installed editor code are listed (see docs/workspace-revamp.md §1-2).
 */
const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

type Combo = string[]; // e.g. ["Mod", "Shift", "S"]
const SHORTCUTS: { group: string; items: [label: string, combo: Combo][] }[] = [
  { group: "글자", items: [
    ["굵게", ["Mod", "B"]], ["기울임", ["Mod", "I"]], ["밑줄", ["Mod", "U"]],
    ["취소선", ["Mod", "Shift", "S"]], ["인라인 코드", ["Mod", "E"]],
  ] },
  { group: "블록으로 바꾸기", items: [
    ["본문", ["Mod", "Alt", "0"]], ["제목 1·2·3", ["Mod", "Alt", "1~3"]],
    ["토글 목록", ["Mod", "Shift", "6"]], ["번호 목록", ["Mod", "Shift", "7"]],
    ["글머리 목록", ["Mod", "Shift", "8"]], ["체크리스트", ["Mod", "Shift", "9"]],
    ["코드 블록", ["Mod", "Alt", "C"]], ["인용", ["Mod", "Alt", "Q"]],
  ] },
  { group: "구조", items: [["들여쓰기", ["Tab"]], ["내어쓰기", ["Shift", "Tab"]], ["실행 취소", ["Mod", "Z"]]] },
];

export function keyLabel(k: string, mac: boolean) {
  if (k === "Mod") return mac ? "⌘" : "Ctrl";
  if (k === "Alt") return mac ? "⌥" : "Alt";
  if (k === "Shift") return mac ? "⇧" : "Shift";
  return k;
}

export function ShortcutHints() {
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [mac, setMac] = useState(false);
  useEffect(() => setMac(isMac()), []);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const hide = () => { if (timer) clearTimeout(timer); timer = null; setPos(null); };
    const down = (e: KeyboardEvent) => {
      if (e.key !== "Shift" || e.repeat) { hide(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      timer = setTimeout(() => {
        const bar = document.querySelector<HTMLElement>(".bn-formatting-toolbar");
        if (!bar) return;
        const r = bar.getBoundingClientRect();
        if (!r.width) return;
        const width = 300;
        setPos({ left: Math.max(8, Math.min(r.left, window.innerWidth - width - 8)), top: r.bottom + 6 });
      }, 350);
    };
    const up = (e: KeyboardEvent) => { if (e.key === "Shift") hide(); };
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    window.addEventListener("blur", hide);
    window.addEventListener("scroll", hide, true);
    return () => {
      hide();
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
      window.removeEventListener("blur", hide);
      window.removeEventListener("scroll", hide, true);
    };
  }, []);

  if (!pos) return null;
  return (
    <div role="tooltip" aria-label="단축키" className="shortcut-hints" style={{ left: pos.left, top: pos.top }}>
      {SHORTCUTS.map((g) => (
        <div key={g.group}>
          <div className="shortcut-hints-group">{g.group}</div>
          {g.items.map(([label, combo]) => (
            <div key={label} className="shortcut-hints-row">
              <span>{label}</span>
              <span>{combo.map((k) => <kbd key={k}>{keyLabel(k, mac)}</kbd>)}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
