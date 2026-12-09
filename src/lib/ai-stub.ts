/**
 * Local/E2E only: a canned model reply so AI routes can be tested without an API key or spend.
 * Never active in production builds (NODE_ENV=production), whatever the env var says.
 */
export function aiStubEnabled(): boolean {
  return process.env.NEWTION_AI_STUB === "1" && process.env.NODE_ENV !== "production";
}

/** Shaped like the SDK's final message: enough for recordAiUsage and for the routes. */
export function stubMessage(text: string, contextChars: number) {
  return {
    model: "claude-opus-5-5",
    stop_reason: "end_turn" as const,
    content: [{ type: "text" as const, text }],
    usage: { input_tokens: Math.ceil(contextChars / 3), output_tokens: Math.ceil(text.length / 2), cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
  };
}
