import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { recordAiUsage } from "@/lib/ai-usage";
import { aiStubEnabled, stubMessage } from "@/lib/ai-stub";
import { safeTz, todayIn } from "@/lib/calendar";
import { normalizeProposals, scheduleSystemPrompt, SCHEDULE_MAX_TEXT, stubProposals } from "@/lib/schedule-ai";
import { supabaseServer } from "@/lib/supabase/server";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * AI schedule suggestions. Input: the sentence the user typed (+ time zone). Output: proposed events
 * only — this route writes nothing to any calendar or page. The user reviews date/time and picks the
 * target calendar in the event form, then saves through the normal (RLS-checked) paths.
 * Sent to Anthropic: the sentence, today's date and the zone. Never existing events or page text.
 */
const Events = z.object({
  events: z.array(z.object({
    title: z.string(),
    date: z.string().describe("YYYY-MM-DD"),
    endDate: z.string().nullable().describe("여러 날이면 마지막 날 YYYY-MM-DD, 아니면 null"),
    allDay: z.boolean(),
    start: z.string().nullable().describe("HH:MM 24시간, 종일이면 null"),
    end: z.string().nullable().describe("HH:MM, 모르면 null"),
    tentative: z.boolean(),
    note: z.string().nullable(),
  })),
});

function bad(status: number, message: string) {
  return Response.json({ error: message }, { status });
}

export async function POST(req: Request) {
  const stub = aiStubEnabled();
  if (!stub && !process.env.ANTHROPIC_API_KEY) return bad(503, "AI가 아직 설정되지 않았습니다.");
  let body: { text?: unknown; tz?: unknown; workspaceId?: unknown };
  try { body = await req.json(); } catch { return bad(400, "잘못된 요청입니다."); }
  const text = typeof body.text === "string" ? body.text.trim() : "";
  if (!text) return bad(400, "일정을 문장으로 적어 주세요.");
  if (text.length > SCHEDULE_MAX_TEXT) return bad(413, `${SCHEDULE_MAX_TEXT}자 이하로 적어 주세요.`);
  const tz = safeTz(typeof body.tz === "string" ? body.tz : undefined);
  const workspaceId = typeof body.workspaceId === "string" && /^[0-9a-f-]{36}$/i.test(body.workspaceId) ? body.workspaceId : null;

  const sb = await supabaseServer();
  const { data: auth } = await sb.auth.getUser();
  if (!auth.user) return bad(401, "로그인이 필요합니다.");
  const today = todayIn(tz); // server's clock, not the client's

  if (stub) {
    const events = normalizeProposals(stubProposals(text, today));
    await recordAiUsage(sb, "schedule-ai", stubMessage(JSON.stringify(events), text.length + 400), workspaceId);
    return Response.json({ events, today, tz });
  }

  try {
    const client = new Anthropic();
    const final = await client.beta.messages.parse({
      model: "claude-opus-5-5",
      max_tokens: 4000,
      output_config: { effort: "low", format: betaZodOutputFormat(Events) },
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: scheduleSystemPrompt(today, tz),
      messages: [{ role: "user", content: `<입력>\n${text}\n</입력>` }],
    });
    await recordAiUsage(sb, "schedule-ai", final, workspaceId);
    if (final.stop_reason === "refusal") return bad(422, "이 문장으로는 일정을 제안할 수 없어요.");
    return Response.json({ events: normalizeProposals(final.parsed_output?.events), today, tz });
  } catch (err) {
    console.error("schedule-ai error", err);
    if (err instanceof Anthropic.RateLimitError) return bad(429, "요청이 많아요. 잠시 후 다시 시도해 주세요.");
    return bad(502, "AI 일정 제안 중 오류가 발생했어요.");
  }
}
