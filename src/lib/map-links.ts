/**
 * Places on calendar events, opened in Google Maps / Apple Maps as plain external links.
 *
 * Rules (also enforced in the DB for the main calendar, see 20261209070616_event_location.sql):
 * - A pasted link is accepted only if it is HTTPS on an explicit map host + path (allowlist below).
 *   No userinfo, no port, no whitespace/backslashes, at most 2048 characters.
 * - Nothing here fetches anything. The server never calls a user-supplied URL (no previews, no
 *   short-link resolution); the browser only navigates when the person clicks.
 * - Links we build carry only place text (name/address) — never the event title, note or the
 *   viewer's position. Directions are offered only from the previous event's place.
 *
 * URL forms:
 *   Google Maps URLs (api=1): /maps/search/?api=1&query=…, /maps/dir/?api=1&origin=…&destination=…
 *   Apple Maps links: https://maps.apple.com/?q=… , ?saddr=…&daddr=…
 */

export type MapProvider = "google" | "apple";

export interface Place {
  /** 장소명, e.g. "합성 카페" */
  name?: string;
  /** 주소 */
  address?: string;
  /** Google/Apple map link (allowlisted HTTPS only) */
  url?: string;
}

export const PLACE_LIMITS = { name: 100, address: 200, url: 2048 } as const;

interface Rule { provider: MapProvider; hosts: string[]; path: RegExp }
/** Explicit hosts and paths. Anything else on these hosts (e.g. google.com/url redirects) is refused. */
const RULES: Rule[] = [
  { provider: "google", hosts: ["www.google.com", "google.com", "www.google.co.kr", "google.co.kr"], path: /^\/maps(\/|$)/ },
  { provider: "google", hosts: ["maps.google.com", "maps.google.co.kr"], path: /^\/(maps(\/|$))?$|^\/maps\// },
  { provider: "google", hosts: ["maps.app.goo.gl"], path: /^\/[A-Za-z0-9_-]{1,64}$/ },
  { provider: "apple", hosts: ["maps.apple.com"], path: /^\/(place|directions|search|p\/[A-Za-z0-9_.~-]{1,64})?$/ },
  { provider: "apple", hosts: ["maps.apple"], path: /^\/p\/[A-Za-z0-9_.~-]{1,64}$/ },
];

export type UrlCheck = { ok: true; url: string; provider: MapProvider } | { ok: false; reason: string };

export function checkMapUrl(raw: string): UrlCheck {
  const s = raw.trim();
  if (!s) return { ok: false, reason: "링크가 비어 있어요." };
  if (s.length > PLACE_LIMITS.url) return { ok: false, reason: "링크가 너무 길어요." };
  if (/[\s\\\u0000-\u001f\u007f]/.test(s)) return { ok: false, reason: "링크에 공백이나 허용되지 않는 문자가 있어요." };
  if (/\/(\.|%2e){1,2}(\/|[?#]|$)/i.test(s)) return { ok: false, reason: "허용되지 않는 링크 형식이에요." };
  if (!/^https:\/\//i.test(s)) return { ok: false, reason: "https:// 로 시작하는 Google 지도 또는 Apple 지도 링크만 붙일 수 있어요." };
  let u: URL;
  try { u = new URL(s); } catch { return { ok: false, reason: "링크 형식이 올바르지 않아요." }; }
  if (u.username || u.password || u.port) return { ok: false, reason: "허용되지 않는 링크 형식이에요." };
  const host = u.hostname.toLowerCase();
  const rule = RULES.find((r) => r.hosts.includes(host));
  if (!rule) return { ok: false, reason: "Google 지도(google.com/maps, maps.app.goo.gl) 또는 Apple 지도(maps.apple.com) 링크만 붙일 수 있어요." };
  if (!rule.path.test(u.pathname)) return { ok: false, reason: "지도 링크가 아니에요. 지도 앱의 ‘공유 → 링크 복사’로 받은 주소를 붙여 주세요." };
  if (u.href.length > PLACE_LIMITS.url) return { ok: false, reason: "링크가 너무 길어요." };
  return { ok: true, url: u.href, provider: rule.provider };
}

const clean = (s: unknown, max: number) => (typeof s === "string" ? s.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** Form validation: an error message, or null. Empty place = fine (place is optional). */
export function validatePlace(p: Place | undefined): string | null {
  if (!p) return null;
  if ((p.name?.trim().length ?? 0) > PLACE_LIMITS.name) return `장소명은 ${PLACE_LIMITS.name}자까지예요.`;
  if ((p.address?.trim().length ?? 0) > PLACE_LIMITS.address) return `주소는 ${PLACE_LIMITS.address}자까지예요.`;
  if (p.url?.trim()) { const c = checkMapUrl(p.url); if (!c.ok) return c.reason; }
  return null;
}

/** Stored data → safe place (drops a link that fails the allowlist; returns undefined when empty). */
export function sanitizePlace(raw: unknown): Place | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const name = clean(r.name, PLACE_LIMITS.name);
  const address = clean(r.address, PLACE_LIMITS.address);
  const c = typeof r.url === "string" && r.url.trim() ? checkMapUrl(r.url) : null;
  const p: Place = {};
  if (name) p.name = name;
  if (address) p.address = address;
  if (c?.ok) p.url = c.url;
  return Object.keys(p).length ? p : undefined;
}

/** Place text from a link we accepted (search/destination parameters, or /maps/place/<name>). */
export function queryFromUrl(url: string): string | null {
  const c = checkMapUrl(url);
  if (!c.ok) return null;
  const u = new URL(c.url);
  for (const k of ["query", "q", "destination", "daddr", "address"]) {
    const v = u.searchParams.get(k)?.trim();
    if (v && !/^-?\d+(\.\d+)?,\s*-?\d+(\.\d+)?$/.test(v)) return v.slice(0, PLACE_LIMITS.address); // not raw coordinates
  }
  const m = c.provider === "google" && u.pathname.match(/^\/maps\/place\/([^/@]+)/);
  if (m) { try { return decodeURIComponent(m[1].replace(/\+/g, " ")).trim().slice(0, PLACE_LIMITS.address) || null; } catch { return null; } }
  return null;
}

/** What to search for: the address if given, else the name, else what the link names. */
export function placeQuery(p: Place | undefined): string | null {
  if (!p) return null;
  return p.address?.trim() || p.name?.trim() || (p.url ? queryFromUrl(p.url) : null) || null;
}

export function placeLabel(p: Place | undefined): string {
  if (!p) return "";
  const host = p.url ? checkMapUrl(p.url) : null;
  return p.name || p.address || (host?.ok ? (host.provider === "google" ? "Google 지도 링크" : "Apple 지도 링크") : "");
}

export function searchUrl(query: string, provider: MapProvider): string {
  const q = encodeURIComponent(query.trim());
  return provider === "google" ? `https://www.google.com/maps/search/?api=1&query=${q}` : `https://maps.apple.com/?q=${q}`;
}

/**
 * "지도 열기": the attached link when it belongs to this provider, otherwise a search for the place
 * text. null = nothing to open with this provider.
 */
export function openUrl(p: Place | undefined, provider: MapProvider): string | null {
  if (!p) return null;
  if (p.url) { const c = checkMapUrl(p.url); if (c.ok && c.provider === provider) return c.url; }
  const q = placeQuery(p);
  return q ? searchUrl(q, provider) : null;
}

/** Directions between two places' text. Only built when both are known: no "from my location". */
export function directionsUrl(from: Place | undefined, to: Place | undefined, provider: MapProvider): string | null {
  const a = placeQuery(from), b = placeQuery(to);
  if (!a || !b || a === b) return null;
  const o = encodeURIComponent(a), d = encodeURIComponent(b);
  return provider === "google"
    ? `https://www.google.com/maps/dir/?api=1&origin=${o}&destination=${d}`
    : `https://maps.apple.com/?saddr=${o}&daddr=${d}`;
}

interface Timed { id: string; date: string; allDay: boolean; start?: string; end?: string; place?: Place }

/**
 * The event right before `e` on the same day that has a place: timed, starting earlier, and
 * finishing no later than `e` starts (or starting earlier when it has no end). null when none.
 */
export function previousPlaced<T extends Timed>(events: T[], e: Timed): T | null {
  if (e.allDay || !e.start) return null;
  let best: T | null = null;
  for (const x of events) {
    if (x.id === e.id || x.allDay || !x.start || x.date !== e.date || !placeQuery(x.place)) continue;
    if (x.start >= e.start) continue;
    if (x.end && x.end > e.start) continue;
    if (!best || x.start > best.start!) best = x;
  }
  return best;
}

/** Device default: Apple Maps on Apple devices, Google elsewhere (both are always offered). */
export function preferredProvider(userAgent: string): MapProvider {
  return /iPhone|iPad|Macintosh/.test(userAgent) ? "apple" : "google";
}
