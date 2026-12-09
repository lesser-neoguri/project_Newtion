/** Writes to a main calendar shared by the main-calendar block and the page calendar's "내 메인 캘린더" target. */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CalEvent } from "./calendar";
import { fromRow, toWritable, type EventRow, type MainEvent } from "./main-calendar";
import { DUPLICATE_MSG, sameEvent } from "./schedule-ai";

/**
 * Adds an event unless the same one (title, days, times) is already there — so pressing save twice,
 * or adding the same AI suggestion again, never creates a second copy. RLS: owner only.
 * Returns an error message, or null when saved.
 */
export async function insertMainEvent(sb: SupabaseClient, calendarId: string, e: CalEvent): Promise<string | null> {
  const { data: same, error } = await sb.from("calendar_events")
    .select("id, title, start_date, end_date, all_day, start_time, end_time, status, note, source, sync_state, version")
    .eq("calendar_id", calendarId).eq("start_date", e.date);
  if (error) return `저장하지 못했어요: ${error.message}`;
  if ((same as EventRow[] | null ?? []).map(fromRow).some((x): x is MainEvent => !!x && sameEvent(x, e))) return DUPLICATE_MSG;
  const { error: e2 } = await sb.from("calendar_events").insert({ calendar_id: calendarId, ...toWritable(e) });
  return e2 ? `저장하지 못했어요: ${e2.message}` : null;
}
