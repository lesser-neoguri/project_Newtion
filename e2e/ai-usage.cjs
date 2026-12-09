/* eslint-disable @typescript-eslint/no-require-imports -- plain Node script, run with `node` */
/**
 * AI usage/cost: my own totals in settings, nobody else's, admin summary only for app admins.
 * LOCAL Supabase + synthetic users only. Run e2e/reset-local.sh first.
 *   APP=http://localhost:3129 SB_URL=http://127.0.0.1:54321 SB_ANON=<local> SB_SERVICE=<local> node e2e/ai-usage.cjs
 * The app-admin row is added and removed with psql in the local DB container (supabase_db_sbstack).
 */
const { chromium } = require("playwright");
const { execFileSync } = require("node:child_process");
const assert = require("node:assert/strict");

const APP = process.env.APP || "http://localhost:3129";
const SB = process.env.SB_URL || "http://127.0.0.1:54321";
const SERVICE = process.env.SB_SERVICE;
const ANON = process.env.SB_ANON;
const PW = "Synthetic!2026";
if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(SB) || !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(APP)) throw new Error("refusing: local only");

const results = [];
async function check(name, fn) {
  try { await fn(); results.push(`ok   ${name}`); }
  catch (e) { results.push(`FAIL ${name}: ${String(e.message).split("\n").slice(0, 4).join(" / ").slice(0, 400)}`); }
}
async function rest(path) {
  const r = await fetch(`${SB}/rest/v1/${path}`, { headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}` } });
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
  return r.json();
}
async function token(email) {
  const r = await fetch(`${SB}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: ANON || SERVICE, "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PW }) });
  const j = await r.json();
  return { jwt: j.access_token, id: j.user.id };
}
async function rpc(jwt, fn, args = {}) {
  const r = await fetch(`${SB}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: ANON || SERVICE, Authorization: `Bearer ${jwt || ANON}`, "Content-Type": "application/json" }, body: JSON.stringify(args) });
  const t = await r.text();
  return { status: r.status, body: t ? JSON.parse(t) : null };
}
const psql = (sql) => execFileSync("docker", ["exec", "supabase_db_sbstack", "psql", "-U", "postgres", "-qtAc", sql]).toString().trim();
async function login(b, email) {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => results.push(`pageerror ${e.message.slice(0, 160)}`));
  await p.goto(`${APP}/login`);
  await p.fill("input[type=email]", email);
  await p.fill("input[type=password]", PW);
  await p.getByRole("button", { name: "로그인", exact: true }).click();
  await p.waitForURL(/\/w(\/|$|\?)/, { timeout: 90000 });
  return p;
}

(async () => {
  const ws = await rest("workspaces?select=id,name");
  const notes = ws.find((w) => w.name === "개인 노트(합성)");
  const dotWs = ws.find((w) => w.name === "Dot 공유(합성)");
  const minsu = await token("minsu@example.test");
  const viewer = await token("viewer@example.test");
  const dot = await token("dot@example.test");
  const outsider = await token("outsider@example.test");
  psql(`delete from public.ai_usage where user_id in ('${minsu.id}','${viewer.id}','${dot.id}','${outsider.id}'); delete from public.app_admins;`);

  await check("record_ai_usage: 본인 기록만 남고, 비회원 워크스페이스는 비워짐", async () => {
    // tidy: 1M in + 100K out on Opus 5.5 = $4 + $2 = $6 (list price → 추정)
    assert.ok([200, 204].includes((await rpc(minsu.jwt, "record_ai_usage", { p_feature: "tidy", p_model: "claude-opus-5-5", p_input: 1000000, p_output: 100000, p_workspace: notes.id })).status));
    assert.ok([200, 204].includes((await rpc(minsu.jwt, "record_ai_usage", { p_feature: "chat", p_model: "claude-opus-5-5", p_input: 1000, p_output: 500, p_cache_read: 9000 })).status));
    assert.ok([200, 204].includes((await rpc(minsu.jwt, "record_ai_usage", { p_feature: "chat", p_model: "unknown-model", p_input: 10, p_output: 10 })).status));
    assert.ok([200, 204].includes((await rpc(outsider.jwt, "record_ai_usage", { p_feature: "chat", p_model: "claude-opus-5-5", p_input: 5, p_output: 5, p_workspace: notes.id })).status));
    assert.equal(psql(`select count(*) from public.ai_usage where user_id='${outsider.id}' and workspace_id is null`), "1");
  });
  await check("잘못된 기능 이름·익명 호출은 거부", async () => {
    assert.ok(400 <= (await rpc(minsu.jwt, "record_ai_usage", { p_feature: "bogus", p_model: "x", p_input: 1, p_output: 1 })).status);
    assert.ok([401, 403].includes((await rpc(null, "record_ai_usage", { p_feature: "chat", p_model: "x", p_input: 1, p_output: 1 })).status));
    assert.ok([401, 403].includes((await rpc(null, "my_ai_usage", {})).status));
  });
  await check("다른 사용자는 민수 사용량을 읽을 수 없음 (테이블 직접·요약 RPC)", async () => {
    const direct = await fetch(`${SB}/rest/v1/ai_usage?select=user_id`, { headers: { apikey: ANON || SERVICE, Authorization: `Bearer ${viewer.jwt}` } });
    assert.deepEqual(await direct.json(), []);
    assert.deepEqual((await rpc(viewer.jwt, "my_ai_usage", { p_days: 30 })).body, []);
    assert.equal((await rpc(viewer.jwt, "ai_usage_admin_summary", { p_days: 30 })).status, 403);
    const own = await fetch(`${SB}/rest/v1/ai_usage?select=user_id`, { headers: { apikey: ANON || SERVICE, Authorization: `Bearer ${minsu.jwt}` } });
    assert.ok((await own.json()).every((r) => r.user_id === minsu.id));
  });

  const b = await chromium.launch();
  const m = await login(b, "minsu@example.test");
  await check("설정 > AI 사용량: 내 호출 수·비용(추정)·기능별 표·요율 없는 호출 안내", async () => {
    await m.goto(`${APP}/w/${notes.id}/settings`);
    const panel = m.locator("[data-ai-usage]");
    await panel.locator("[data-ai-calls]").waitFor({ timeout: 30000 });
    assert.equal(await panel.locator("[data-ai-calls]").innerText(), "3");
    const cost = await panel.locator("[data-ai-cost]").innerText();
    assert.match(cost, /^\$6\.02/, cost); // $6 + chat $0.0158
    assert.match(cost, /추정/);
    assert.equal(await panel.locator('[data-ai-feature="tidy"] td').first().innerText(), "문서 정리");
    assert.equal(await panel.locator('[data-ai-feature="chat"] td').nth(1).innerText(), "2");
    assert.match(await panel.innerText(), /요율이 등록되지 않은 모델 호출 1건/);
    assert.equal(await m.locator("[data-ai-admin]").count(), 0);
    const txt = await panel.innerText();
    assert.match(txt, /추정 비용 \(USD\)/);
    assert.match(await panel.locator("[data-ai-estimate-note]").innerText(), /추정치.*실제 청구액이 아니/);
    const lim = await panel.locator("[data-ai-record-limit]").innerText();
    assert.match(lim, /기록 한도.*시간당 300건.*호출이나 지출을 막지 않아요/);
    assert.ok(!/상한/.test(txt), "must not call the record limit a cap");
  });
  const v = await login(b, "viewer@example.test");
  await check("뷰어(같은 워크스페이스)에게는 민수 사용량이 안 보임", async () => {
    await v.goto(`${APP}/w/${notes.id}/settings`);
    await v.locator("[data-ai-usage-empty]").waitFor({ timeout: 30000 });
    assert.equal(await v.locator("[data-ai-admin]").count(), 0);
  });

  // dot: 1 call of its own, before becoming admin
  assert.ok([200, 204].includes((await rpc(dot.jwt, "record_ai_usage", { p_feature: "search-ai", p_model: "claude-opus-5-5", p_input: 100, p_output: 50 })).status));
  psql(`insert into public.app_admins(user_id) values ('${dot.id}')`);
  const d = await login(b, "dot@example.test");
  await check("앱 관리자 본인 집계: 관리자여도 '내 사용량'엔 자기 호출 1건만 (my_ai_usage도 자기 것만)", async () => {
    await d.goto(`${APP}/w/${dotWs.id}/settings`);
    const panel = d.locator("[data-ai-usage]");
    await panel.locator("[data-ai-calls]").waitFor({ timeout: 30000 });
    assert.equal(await panel.locator("[data-ai-calls]").innerText(), "1");
    assert.equal(await panel.locator('[data-ai-feature="search-ai"]').count(), 1);
    assert.equal(await panel.locator('[data-ai-feature="tidy"]').count(), 0);
    const mine = (await rpc(dot.jwt, "my_ai_usage", { p_days: 30 })).body;
    assert.equal(mine.reduce((n, r) => n + Number(r.calls), 0), 1);
  });
  await check("앱 관리자 전체 집계: 사용자별 합계가 본인 집계와 분리돼 맞게 나옴 (민수 3·dot 1·외부인 1), 내용 없음", async () => {
    const admin = d.locator("[data-ai-admin]");
    await admin.waitFor({ timeout: 30000 });
    assert.match(await admin.innerText(), /추정치.*300건 기록 한도/);
    await admin.getByRole("button", { name: "불러오기" }).click();
    await admin.locator("tbody tr").first().waitFor({ timeout: 15000 });
    const calls = async (id) => (await admin.locator(`[data-ai-admin-row="${id}"]`).evaluateAll((rs) => rs.map((r) => Number(r.getAttribute("data-ai-admin-calls"))))).reduce((a, n) => a + n, 0);
    assert.equal(await calls(minsu.id), 3);
    assert.equal(await calls(dot.id), 1);
    assert.equal(await calls(outsider.id), 1);
    assert.equal(await d.locator("[data-ai-usage] [data-ai-calls]").innerText(), "1", "own panel unchanged by admin view");
    const r = await rpc(dot.jwt, "ai_usage_admin_summary", { p_days: 30 });
    assert.equal(r.status, 200);
    const keys = Object.keys(r.body[0]).sort().join(",");
    assert.ok(!/prompt|content|text|message/.test(keys), keys);
  });
  await check("일반 사용자(민수)는 관리자 집계 RPC 거부, 화면에도 관리자 영역 없음", async () => {
    assert.equal((await rpc(minsu.jwt, "ai_usage_admin_summary", { p_days: 30 })).status, 403);
    await m.reload();
    await m.locator("[data-ai-usage] [data-ai-calls]").waitFor({ timeout: 30000 });
    assert.equal(await m.locator("[data-ai-admin]").count(), 0);
  });
  psql("delete from public.app_admins");
  await check("관리자 해제 후 요약 RPC 다시 거부", async () => {
    assert.equal((await rpc(dot.jwt, "ai_usage_admin_summary", { p_days: 30 })).status, 403);
  });

  psql(`delete from public.ai_usage where user_id in ('${minsu.id}','${viewer.id}','${dot.id}','${outsider.id}')`);
  await b.close();
  console.log(results.join("\n"));
  const ok = results.filter((x) => x.startsWith("ok")).length;
  console.log(`\n${ok}/${results.filter((x) => /^(ok|FAIL)/.test(x)).length} passed`);
  process.exit(results.some((x) => /^(FAIL|pageerror)/.test(x)) ? 1 : 0);
})().catch((e) => { console.error("CRASH", e); process.exit(2); });
