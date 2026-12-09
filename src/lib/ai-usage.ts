/**
 * Record token usage of one AI call for the signed-in user (server routes only).
 * Only counts are stored: never prompts, answers or page content. Failures are logged and ignored
 * so a recording problem never breaks the AI feature itself.
 */
export type AiFeature = "tidy" | "chat" | "icon-suggest" | "search-ai" | "page-ask" | "schedule-ai";

type UsageLike = {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
};

type RpcClient = { rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ error: { message: string } | null }> };

export function usageArgs(feature: AiFeature, model: string, usage: UsageLike | null | undefined, workspaceId?: string | null) {
  const n = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.round(v) : 0);
  return {
    p_feature: feature,
    p_model: (model || "unknown").slice(0, 100),
    p_input: n(usage?.input_tokens),
    p_output: n(usage?.output_tokens),
    p_cache_read: n(usage?.cache_read_input_tokens),
    p_cache_write: n(usage?.cache_creation_input_tokens),
    p_workspace: workspaceId ?? null,
  };
}

export async function recordAiUsage(
  sb: RpcClient, feature: AiFeature, message: { model: string; usage?: UsageLike | null } | null | undefined, workspaceId?: string | null,
) {
  if (!message) return;
  try {
    const { error } = await sb.rpc("record_ai_usage", usageArgs(feature, message.model, message.usage, workspaceId));
    if (error) console.error("ai usage not recorded", feature, error.message);
  } catch (e) {
    console.error("ai usage not recorded", feature, e);
  }
}
