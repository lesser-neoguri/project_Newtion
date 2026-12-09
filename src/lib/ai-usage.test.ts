import { test } from "node:test";
import assert from "node:assert/strict";
import { recordAiUsage, usageArgs } from "./ai-usage.ts";

test("usage args: counts only, cache fields mapped, bad numbers become 0", () => {
  assert.deepEqual(
    usageArgs("chat", "claude-opus-5-5", { input_tokens: 1200, output_tokens: 300.4, cache_read_input_tokens: 9000, cache_creation_input_tokens: null }, "ws1"),
    { p_feature: "chat", p_model: "claude-opus-5-5", p_input: 1200, p_output: 300, p_cache_read: 9000, p_cache_write: 0, p_workspace: "ws1" },
  );
  assert.deepEqual(usageArgs("tidy", "", { input_tokens: -5, output_tokens: Number.NaN }), {
    p_feature: "tidy", p_model: "unknown", p_input: 0, p_output: 0, p_cache_read: 0, p_cache_write: 0, p_workspace: null,
  });
});

test("recording never throws, even when the database refuses", async () => {
  const calls: unknown[] = [];
  const err = console.error; console.error = () => {};
  try {
    await recordAiUsage({ rpc: async (fn, args) => { calls.push([fn, args]); return { error: { message: "denied" } }; } }, "chat", { model: "m", usage: { input_tokens: 1 } });
    await recordAiUsage({ rpc: () => { throw new Error("network"); } }, "chat", { model: "m" });
    await recordAiUsage({ rpc: async () => ({ error: null }) }, "chat", null);
  } finally { console.error = err; }
  assert.equal(calls.length, 1);
  assert.equal((calls[0] as [string])[0], "record_ai_usage");
});
