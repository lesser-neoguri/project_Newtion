/**
 * Handwriting ("필기") block data. Strokes are page content: whoever can read the page sees them,
 * editors can add/erase. Coordinates are logical units on a canvas 1000 wide (any screen width),
 * integers, stored as "x y x y …" to keep the JSON small.
 */

export const INK_W = 1000;
export const INK_MIN_H = 300;
export const INK_MAX_H = 4000;
export const INK_GROW = 400;
export const INK_MAX_STROKES = 3000;
export const INK_MAX_POINTS = 4000;
/** Whole block JSON. Bigger drawings belong in a second block (keeps saves and Markdown fast). */
export const INK_MAX_BYTES = 400_000;

export const INK_COLORS = [
  { c: "#1f2328", name: "검정" },
  { c: "#2563eb", name: "파랑" },
  { c: "#dc2626", name: "빨강" },
  { c: "#16a34a", name: "초록" },
] as const;
export const INK_SIZES = [
  { w: 2, name: "가는 펜" },
  { w: 5, name: "굵은 펜" },
  { w: 14, name: "형광펜" },
] as const;

export type InkStroke = { id: string; c: string; w: number; p: string; by?: string };
export type InkData = { h: number; strokes: InkStroke[] };
export const INK_DEFAULT: InkData = { h: 500, strokes: [] };

export const clampH = (h: number) => Math.min(INK_MAX_H, Math.max(INK_MIN_H, Math.round(Number(h) || INK_DEFAULT.h)));

export function encodePoints(pts: number[]): string {
  return pts.map((v) => Math.round(v)).join(" ");
}
export function decodePoints(p: string): number[] {
  if (typeof p !== "string" || !p) return [];
  const out: number[] = [];
  for (const s of p.split(" ")) { const n = Number(s); if (Number.isFinite(n)) out.push(n); }
  return out.length % 2 ? out.slice(0, -1) : out;
}

/** Appends a point unless it is closer than `min` to the last one. Returns whether it was kept. */
export function pushPoint(pts: number[], x: number, y: number, h: number, min = 1.5): boolean {
  const cx = Math.min(INK_W, Math.max(0, x)), cy = Math.min(h, Math.max(0, y));
  const n = pts.length;
  if (n >= 2 && Math.hypot(cx - pts[n - 2], cy - pts[n - 1]) < min) return false;
  if (n / 2 >= INK_MAX_POINTS) return false;
  pts.push(cx, cy);
  return true;
}

/** Smooth SVG path through the points (quadratic curves via midpoints). A single point → a dot. */
export function pathD(pts: number[]): string {
  const r = (v: number) => Math.round(v * 10) / 10;
  if (pts.length < 2) return "";
  if (pts.length === 2) return `M${r(pts[0])} ${r(pts[1])}l0.01 0`;
  let d = `M${r(pts[0])} ${r(pts[1])}`;
  for (let i = 2; i < pts.length - 2; i += 2) {
    const mx = (pts[i] + pts[i + 2]) / 2, my = (pts[i + 1] + pts[i + 3]) / 2;
    d += `Q${r(pts[i])} ${r(pts[i + 1])} ${r(mx)} ${r(my)}`;
  }
  return d + `L${r(pts[pts.length - 2])} ${r(pts[pts.length - 1])}`;
}

/** Cleans data from storage / AI / Markdown: valid strokes only, unique ids, height in range. */
export function normalizeInk(d: Partial<InkData> | null | undefined): InkData {
  const seen = new Set<string>();
  const strokes: InkStroke[] = [];
  for (const s of Array.isArray(d?.strokes) ? d!.strokes : []) {
    if (!s || typeof s.id !== "string" || !s.id || seen.has(s.id) || typeof s.p !== "string") continue;
    seen.add(s.id);
    strokes.push({ id: s.id, c: /^#[0-9a-f]{3,8}$/i.test(s.c) ? s.c : INK_COLORS[0].c, w: Math.min(40, Math.max(1, Number(s.w) || 2)), p: s.p, ...(s.by ? { by: String(s.by) } : {}) });
  }
  return { h: clampH(d?.h ?? INK_DEFAULT.h), strokes };
}

export type AddResult = { data: InkData; added: boolean; error?: string };

/**
 * Adds a stroke. Same id twice (pointerup + pointercancel, a retried save, a replayed update) is a
 * no-op, so a stroke can never be saved twice.
 */
export function addStroke(d: InkData, s: InkStroke): AddResult {
  if (d.strokes.some((x) => x.id === s.id)) return { data: d, added: false };
  if (decodePoints(s.p).length < 2) return { data: d, added: false };
  if (d.strokes.length >= INK_MAX_STROKES) return { data: d, added: false, error: "필기가 너무 많아요. 새 필기 블록에 이어서 써 주세요." };
  const next = { ...d, strokes: [...d.strokes, s] };
  if (JSON.stringify(next).length > INK_MAX_BYTES) return { data: d, added: false, error: "필기가 너무 커요. 새 필기 블록에 이어서 써 주세요." };
  return { data: next, added: true };
}

export function removeStrokes(d: InkData, ids: Iterable<string>): InkData {
  const drop = new Set(ids);
  if (!drop.size) return d;
  const strokes = d.strokes.filter((s) => !drop.has(s.id));
  return strokes.length === d.strokes.length ? d : { ...d, strokes };
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Strokes within `radius` of (x, y) — for the stroke eraser. */
export function strokesAt(d: InkData, x: number, y: number, radius = 10): string[] {
  const hit: string[] = [];
  for (const s of d.strokes) {
    const p = decodePoints(s.p);
    const reach = radius + s.w / 2;
    if (p.length === 2 ? Math.hypot(x - p[0], y - p[1]) <= reach : (() => {
      for (let i = 0; i + 3 < p.length; i += 2) if (segDist(x, y, p[i], p[i + 1], p[i + 2], p[i + 3]) <= reach) return true;
      return false;
    })()) hit.push(s.id);
  }
  return hit;
}

/** Lowest point used, so "shrink" never cuts ink off. */
export function usedHeight(d: InkData): number {
  let max = 0;
  for (const s of d.strokes) { const p = decodePoints(s.p); for (let i = 1; i < p.length; i += 2) max = Math.max(max, p[i] + s.w); }
  return Math.ceil(max);
}

/**
 * Which pointers draw. Mouse and pen always (when editable). Fingers only when "손가락으로 쓰기" is on,
 * so a finger swipe over the canvas scrolls the page on a phone. While a pen is down, touches are
 * ignored (palm resting on the screen).
 */
export function pointerDraws(o: { editable: boolean; pointerType: string; finger: boolean; penDown: boolean }): boolean {
  if (!o.editable) return false;
  if (o.pointerType === "touch") return o.finger && !o.penDown;
  return o.pointerType === "pen" || o.pointerType === "mouse" || o.pointerType === "";
}
