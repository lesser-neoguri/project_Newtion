/**
 * Progress log entries (table row_progress) → readable Korean lines. Pure, no React.
 * The card holds the current state; these lines are its history.
 */
import type { DbSchema, PropValue } from "./types.ts";

export interface ProgressEntry {
  id: string;
  row_id: string;
  author_id: string | null;
  actor_kind: "user" | "mcp";
  kind: "note" | "change" | "created";
  prop_id: string | null;
  from_value: PropValue;
  to_value: PropValue;
  body: string | null;
  created_at: string;
}

const isEmpty = (v: PropValue) => v == null || v === "" || (Array.isArray(v) && v.length === 0);

/** "12월 10일" for YYYY-MM-DD (dates are calendar dates, no time zone conversion). */
export function dateLabel(v: string) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  return m ? `${Number(m[2])}월 ${Number(m[3])}일` : v;
}

export function valueLabel(schema: DbSchema, propId: string, v: PropValue, nameOf: (id: string) => string): string {
  if (isEmpty(v)) return "없음";
  const prop = schema.properties.find((p) => p.id === propId);
  const one = (x: string) => {
    if (!prop) return x;
    if (prop.type === "person") return nameOf(x);
    if (prop.type === "date") return dateLabel(x);
    if (prop.type === "status" || prop.type === "select") return prop.options?.find((o) => o.id === x)?.name ?? x;
    return x;
  };
  return Array.isArray(v) ? v.map((x) => one(String(x))).join(", ") : one(String(v));
}

/** What happened, without the who/when: "상태: 할 일 → 진행 중". */
export function describe(e: ProgressEntry, schema: DbSchema, nameOf: (id: string) => string): string {
  if (e.kind === "created") return "카드를 만들었어요";
  if (e.kind === "note") return e.body ?? "";
  const prop = schema.properties.find((p) => p.id === e.prop_id);
  const name = prop?.name ?? e.prop_id ?? "속성";
  return `${name}: ${valueLabel(schema, e.prop_id!, e.from_value, nameOf)} → ${valueLabel(schema, e.prop_id!, e.to_value, nameOf)}`;
}

/** Who: display name, marked when the change came through MCP (an agent or tool using a token). */
export function actorLabel(e: ProgressEntry, nameOf: (id: string) => string): string {
  const who = e.author_id ? nameOf(e.author_id) : "알 수 없음";
  return e.actor_kind === "mcp" ? `${who} (MCP 연동)` : who;
}

/** "방금", "5분 전", "3시간 전", "2일 전", then "2026. 12. 1." */
export function relTime(iso: string, now: Date = new Date()): string {
  const s = Math.max(0, (now.getTime() - new Date(iso).getTime()) / 1000);
  if (s < 60) return "방금";
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  if (s < 86400) return `${Math.floor(s / 3600)}시간 전`;
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}일 전`;
  const d = new Date(iso);
  return `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}.`;
}

/** Latest entry per row (entries sorted newest first). */
export function latestByRow(entries: ProgressEntry[]): Map<string, ProgressEntry> {
  const out = new Map<string, ProgressEntry>();
  for (const e of entries) if (!out.has(e.row_id)) out.set(e.row_id, e);
  return out;
}

/** Overdue = due date before today and not in a "done" status. */
export function isOverdue(due: PropValue, statusOptionName: string | undefined, today: string): boolean {
  return typeof due === "string" && due.slice(0, 10) < today && statusOptionName !== "완료";
}
