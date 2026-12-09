"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Eraser, Hand, MoveVertical, PenLine, Trash2, Undo2 } from "lucide-react";
import { useWorkspace } from "@/components/workspace-context";
import {
  addStroke, clampH, decodePoints, encodePoints, INK_COLORS, INK_DEFAULT, INK_GROW, INK_MAX_H, INK_SIZES, INK_W,
  normalizeInk, pathD, pointerDraws, pushPoint, removeStrokes, strokesAt, usedHeight, type InkData,
} from "@/lib/ink";
import { Btn, Shell, uid, useBlockData, type AnyBlock, type AnyEditor } from "./common";

type Live = { pointerId: number; type: string; id: string; pts: number[]; erase: boolean; hits: Set<string> };

/**
 * Handwriting. Apple Pencil (and a mouse) always writes; a finger scrolls the page unless
 * "손가락으로 쓰기" is on, and touches are ignored while the pencil is down (palm rest).
 * Strokes are page content: readers of the page see them, only editors can draw.
 */
export function InkView({ block, editor }: { block: AnyBlock; editor: AnyEditor }) {
  const [raw, set, editable] = useBlockData<InkData>(block, editor, INK_DEFAULT);
  const data = useMemo(() => normalizeInk(raw), [raw]);
  const { me } = useWorkspace();
  const [color, setColor] = useState<string>(INK_COLORS[0].c);
  const [size, setSize] = useState<number>(INK_SIZES[0].w);
  const [erase, setErase] = useState(false);
  const [finger, setFinger] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const svg = useRef<SVGSVGElement>(null);
  const livePath = useRef<SVGPathElement>(null);
  const live = useRef<Live | null>(null);
  const mine = useRef<string[]>([]);
  const fingerRef = useRef(finger);
  fingerRef.current = finger;

  // iOS scrolls on a pencil drag unless its touchstart is cancelled; fingers keep scrolling.
  useEffect(() => {
    const el = svg.current;
    if (!el || !editable) return;
    const onTouch = (e: TouchEvent) => {
      const t = e.touches[0] as (Touch & { touchType?: string }) | undefined;
      if (fingerRef.current || t?.touchType === "stylus") e.preventDefault();
    };
    el.addEventListener("touchstart", onTouch, { passive: false });
    el.addEventListener("touchmove", onTouch, { passive: false });
    return () => { el.removeEventListener("touchstart", onTouch); el.removeEventListener("touchmove", onTouch); };
  }, [editable]);

  const toLogical = (e: { clientX: number; clientY: number }) => {
    const r = svg.current!.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * INK_W, ((e.clientY - r.top) / r.height) * data.h] as const;
  };

  const drawLive = () => {
    const l = live.current;
    if (livePath.current) livePath.current.setAttribute("d", l && !l.erase ? pathD(l.pts) : "");
  };

  const finish = (commit: boolean) => {
    const l = live.current;
    live.current = null; // first call wins: pointerup + pointercancel / lostpointercapture can't save twice
    drawLive();
    if (!l || !commit) { setHidden(new Set()); return; }
    if (l.erase) {
      if (l.hits.size) set((d) => removeStrokes(normalizeInk(d), l.hits));
      setHidden(new Set());
      return;
    }
    const stroke = { id: l.id, c: color, w: size, p: encodePoints(l.pts), by: me.id };
    let failed: string | undefined;
    set((d) => { const r = addStroke(normalizeInk(d), stroke); failed = r.error; return r.data; });
    if (failed) setError(failed);
    else { setError(null); mine.current.push(l.id); }
  };

  const eraseAt = (x: number, y: number) => {
    const l = live.current!;
    const before = l.hits.size;
    for (const id of strokesAt(data, x, y, 10)) l.hits.add(id);
    if (l.hits.size !== before) setHidden(new Set(l.hits));
  };

  const onDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (live.current) {
      // A second finger while drawing with a finger = pinch/scroll, not ink.
      if (e.pointerType === "touch" && live.current.type === "touch") finish(false);
      return;
    }
    if (!pointerDraws({ editable, pointerType: e.pointerType, finger, penDown: false })) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
    const [x, y] = toLogical(e);
    live.current = { pointerId: e.pointerId, type: e.pointerType, id: uid() + uid(), pts: [], erase, hits: new Set() };
    if (erase) eraseAt(x, y);
    else pushPoint(live.current.pts, x, y, data.h);
    drawLive();
  };
  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const l = live.current;
    if (!l || e.pointerId !== l.pointerId) return;
    e.preventDefault();
    const events = (e.nativeEvent.getCoalescedEvents?.() ?? []).length ? e.nativeEvent.getCoalescedEvents() : [e.nativeEvent];
    for (const ev of events) {
      const [x, y] = toLogical(ev);
      if (l.erase) eraseAt(x, y);
      else pushPoint(l.pts, x, y, data.h);
    }
    drawLive();
  };
  const onUp = (e: React.PointerEvent<SVGSVGElement>) => {
    if (live.current && e.pointerId === live.current.pointerId) finish(true);
  };
  // The browser took the gesture over (scroll/zoom). Pencil ink is kept; a finger stroke is dropped.
  const onCancel = (e: React.PointerEvent<SVGSVGElement>) => {
    if (live.current && e.pointerId === live.current.pointerId) finish(live.current.type !== "touch");
  };

  const undo = () => {
    const present = new Set(data.strokes.map((s) => s.id));
    while (mine.current.length && !present.has(mine.current[mine.current.length - 1])) mine.current.pop();
    const id = mine.current.pop();
    if (id) set((d) => removeStrokes(normalizeInk(d), [id]));
  };
  const clearAll = () => {
    if (!data.strokes.length || !confirm("이 필기를 모두 지울까요? (Ctrl+Z로 되돌릴 수 있어요)")) return;
    set((d) => ({ ...normalizeInk(d), strokes: [] }));
  };
  const grow = () => set((d) => { const n = normalizeInk(d); return { ...n, h: clampH(n.h + INK_GROW) }; });
  const shrink = () => set((d) => { const n = normalizeInk(d); return { ...n, h: clampH(Math.max(usedHeight(n) + 20, n.h - INK_GROW)) }; });

  const lines = useMemo(() => Array.from({ length: Math.floor(data.h / 50) }, (_, i) => (i + 1) * 50), [data.h]);

  return (
    <Shell icon="✍️" title="필기" className="nb-ink">
      {editable && (
        <div className="mb-2 flex flex-wrap items-center gap-1" data-ink-tools>
          {INK_COLORS.map((k) => (
            <button key={k.c} type="button" title={k.name} aria-label={`${k.name} 펜`} aria-pressed={!erase && color === k.c}
              onClick={() => { setColor(k.c); setErase(false); }}
              className={`h-7 w-7 rounded-full border-2 ${!erase && color === k.c ? "border-[var(--text)]" : "border-transparent"}`}>
              <span className="mx-auto block h-4 w-4 rounded-full" style={{ background: k.c }} />
            </button>
          ))}
          <span className="mx-1 h-5 w-px bg-[var(--line)]" />
          {INK_SIZES.map((k) => (
            <Btn key={k.w} title={k.name} active={!erase && size === k.w} onClick={() => { setSize(k.w); setErase(false); }}>
              <PenLine size={k.w > 4 ? 16 : 13} />
            </Btn>
          ))}
          <Btn title="지우개 (획 단위)" active={erase} onClick={() => setErase((v) => !v)}><span data-ink-eraser><Eraser size={14} /></span></Btn>
          <Btn title="내가 쓴 마지막 획 되돌리기" onClick={undo}><span data-ink-undo><Undo2 size={14} /></span></Btn>
          <span className="mx-1 h-5 w-px bg-[var(--line)]" />
          <button type="button" data-ink-finger aria-pressed={finger} onClick={() => setFinger((v) => !v)}
            title="끄면 손가락은 화면을 넘기고, 펜슬로만 써요"
            className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-xs ${finger ? "border-[var(--accent,#2563eb)] bg-hover" : "border-line"}`}>
            <Hand size={12} /> 손가락으로 쓰기 {finger ? "켬" : "끔"}
          </button>
          <Btn title="아래로 공간 늘리기" disabled={data.h >= INK_MAX_H} onClick={grow}><span data-ink-grow><MoveVertical size={14} /></span></Btn>
          <Btn title="빈 공간 줄이기" onClick={shrink}><span className="text-xs">줄이기</span></Btn>
          <Btn title="모두 지우기" onClick={clearAll}><Trash2 size={14} /></Btn>
        </div>
      )}
      <svg
        ref={svg}
        data-ink={data.strokes.length}
        data-ink-readonly={editable ? undefined : ""}
        viewBox={`0 0 ${INK_W} ${data.h}`}
        role="img"
        aria-label={`필기 (${data.strokes.length}획)`}
        className="block w-full select-none rounded-md border border-line bg-[var(--bg)]"
        style={{
          aspectRatio: `${INK_W} / ${data.h}`,
          height: "auto",
          touchAction: !editable ? "auto" : finger ? "none" : "pan-x pan-y pinch-zoom",
          cursor: editable ? (erase ? "cell" : "crosshair") : "default",
          WebkitUserSelect: "none",
          WebkitTouchCallout: "none",
        }}
        onPointerDown={editable ? onDown : undefined}
        onPointerMove={editable ? onMove : undefined}
        onPointerUp={editable ? onUp : undefined}
        onPointerCancel={editable ? onCancel : undefined}
        onLostPointerCapture={editable ? onUp : undefined}
        onContextMenu={editable ? (e) => e.preventDefault() : undefined}
      >
        {lines.map((y) => <line key={y} x1={0} x2={INK_W} y1={y} y2={y} stroke="currentColor" strokeOpacity={0.07} strokeWidth={1} />)}
        {data.strokes.map((s) => (
          <path key={s.id} data-stroke={s.id} d={pathD(decodePoints(s.p))} fill="none" stroke={s.c} strokeWidth={s.w}
            strokeLinecap="round" strokeLinejoin="round" strokeOpacity={s.w >= 10 ? 0.35 : hidden.has(s.id) ? 0.15 : 1} />
        ))}
        <path ref={livePath} fill="none" stroke={color} strokeWidth={size} strokeLinecap="round" strokeLinejoin="round" strokeOpacity={size >= 10 ? 0.35 : 1} />
      </svg>
      {error && <p className="mt-1 text-xs text-red-500" role="alert">{error}</p>}
      {!editable && !data.strokes.length && <p className="mt-1 text-xs text-muted">아직 필기가 없어요.</p>}
    </Shell>
  );
}
