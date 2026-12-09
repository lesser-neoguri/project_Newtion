/* eslint-disable @typescript-eslint/no-require-imports -- plain Node script, run with `node` */
/**
 * AI answer insertion: allowed only when everyone who can read the target page can read every source.
 * Synthetic workspaces with different member sets; checks /api/answer-scope as each user (their own
 * session), and the search dialog UI end to end. LOCAL stack + AI stub + synthetic data only.
 */
const { chromium } = require("playwright");
const assert = require("node:assert/strict");

const APP = process.env.APP || "http://localhost:3129";
const SB = process.env.SB_URL || "http://127.0.0.1:54321";
const SERVICE = process.env.SB_SERVICE;
const ANON = process.env.SB_ANON || SERVICE;
const PW = "Synthetic!2026";
if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(SB) || !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(APP)) throw new Error("refusing: local only");

const results = [];
async function check(name, fn) {
  try { await fn(); results.push(`ok   ${name}`); }
  catch (e) { results.push(`FAIL ${name}: ${String(e.message).split("\n").slice(0, 12).join(" / ").slice(0, 1400)}`); }
}
async function rest(p, { method = "GET", body, jwt } = {}) {
  const r = await fetch(`${SB}/rest/v1/${p}`, {
    method, headers: { apikey: jwt ? ANON : SERVICE, Authorization: `Bearer ${jwt || SERVICE}`, "Content-Type": "application/json", Prefer: "return=representation" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`${r.status} ${t}`);
  return t ? JSON.parse(t) : null;
}
async function token(email) {
  const r = await fetch(`${SB}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: ANON, "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PW }) });
  return (await r.json()).access_token;
}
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
const scope = (p, body) => p.evaluate(async (b) => { const r = await fetch("/api/answer-scope", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(b) }); return { status: r.status, ...(await r.json()) }; }, body);

(async () => {
  const jwt = { minsu: await token("minsu@example.test"), dot: await token("dot@example.test") };
  const rpc = async (who, fn, args) => rest(`rpc/${fn}`, { method: "POST", jwt: jwt[who], body: args });
  const mkWs = async (who, name) => rpc(who, "create_workspace", { p_name: name, p_icon: "🧪" });
  const owner = async (w) => (await rest(`workspaces?id=eq.${w}&select=created_by`))[0].created_by;
  const page = async (w, title, text) => (await rest("pages", { method: "POST", body: {
    workspace_id: w, kind: "doc", title, created_by: await owner(w), updated_by: await owner(w), position: 1,
    content: [{ id: "p1", type: "paragraph", props: {}, content: [{ type: "text", text, styles: {} }], children: [] }] } }))[0];

  // A: 민수 혼자 / B: 민수+뷰어 / C: 민수+뷰어(A와 같은 공간 비교용 아님) / D: dot 소유, 민수 편집자 / E: dot+민수
  const A = await mkWs("minsu", "범위A(합성)");
  const B = await mkWs("minsu", "범위B(합성)");
  await rpc("minsu", "invite_member", { p_workspace: B, p_email: "viewer@example.test", p_role: "viewer" });
  const D = await mkWs("dot", "범위D(합성)");
  await rpc("dot", "invite_member", { p_workspace: D, p_email: "minsu@example.test", p_role: "editor" });
  const E = await mkWs("dot", "범위E(합성)");
  await rpc("dot", "invite_member", { p_workspace: E, p_email: "minsu@example.test", p_role: "editor" });
  const WORD = "범위확인잼";
  const pA = await page(A, "A 대상(합성)", "A 본문");
  const pA2 = await page(A, "A 근거(합성)", `${WORD} A 근거`);
  const pB = await page(B, "B 근거(합성)", `${WORD} B 근거`);
  const pD = await page(D, "D 대상(합성)", "D 본문");
  const pE = await page(E, "E 근거(합성)", "E 근거");

  const b = await chromium.launch();
  const m = await login(b, "minsu@example.test");

  await check("같은 워크스페이스 근거 → 넣기 허용", async () => {
    assert.deepEqual(await scope(m, { pageId: pA.id, sourcePageIds: [pA2.id] }), { status: 200, ok: true });
    assert.deepEqual(await scope(m, { pageId: pA.id, sourceWorkspaceIds: [A] }), { status: 200, ok: true });
  });
  await check("대상(A: 민수) ⊆ 근거(B: 민수+뷰어), 내가 A 주인·초대 없음 → 허용", async () => {
    assert.deepEqual(await scope(m, { pageId: pA.id, sourcePageIds: [pB.id] }), { status: 200, ok: true });
  });
  await check("대상(B: 민수+뷰어) ⊄ 근거(A: 민수) → 개인 미리보기(readers-differ)", async () => {
    const pB2 = await page(B, "B 대상(합성)", "B 본문");
    assert.deepEqual(await scope(m, { pageId: pB2.id, sourcePageIds: [pA2.id] }), { status: 200, ok: false, reason: "readers-differ" });
  });
  await check("대상 A에 초대 대기 1건 생기면 같은 근거라도 readers-differ", async () => {
    await rpc("minsu", "invite_member", { p_workspace: A, p_email: "nobody-yet@example.test", p_role: "viewer" });
    assert.deepEqual(await scope(m, { pageId: pA.id, sourcePageIds: [pB.id] }), { status: 200, ok: false, reason: "readers-differ" });
    assert.deepEqual(await scope(m, { pageId: pA.id, sourcePageIds: [pA2.id] }), { status: 200, ok: true }, "same workspace still fine");
  });
  await check("대상 D(dot+민수) ⊆ 근거 E(dot+민수)이지만 민수는 D 주인이 아니라 초대 목록 확인 불가 → unproven", async () => {
    assert.deepEqual(await scope(m, { pageId: pD.id, sourcePageIds: [pE.id] }), { status: 200, ok: false, reason: "unproven" });
  });
  await check("내가 못 읽는 근거·대상, 읽기 전용, 로그인 없음 → 넣기 불가", async () => {
    const pX = await page(await mkWs("dot", "범위X(합성)"), "X 비밀(합성)", "비밀");
    assert.deepEqual(await scope(m, { pageId: pA.id, sourcePageIds: [pX.id] }), { status: 200, ok: false, reason: "unproven" });
    assert.deepEqual(await scope(m, { pageId: pX.id, sourcePageIds: [pA2.id] }), { status: 200, ok: false, reason: "unproven" });
    const v = await login(b, "viewer@example.test");
    assert.deepEqual(await scope(v, { pageId: pB.id, sourcePageIds: [pB.id] }), { status: 200, ok: false, reason: "read-only" });
    await v.context().close();
    const anon = await fetch(`${APP}/api/answer-scope`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pageId: pA.id, sourcePageIds: [pA2.id] }) });
    assert.equal(anon.status, 401);
    assert.equal((await anon.json()).ok, false);
  });
  await check("UI: B 대상 페이지에서 모든 워크스페이스 AI 검색(근거 A·B) → 넣기 버튼 없이 개인 미리보기", async () => {
    const pB3 = await page(B, "B 화면(합성)", "B 화면");
    await m.goto(`${APP}/w/${B}/p/${pB3.id}`);
    await m.waitForSelector(".bn-editor", { timeout: 30000 });
    await m.waitForTimeout(1500);
    for (let i = 0; i < 4 && !(await m.locator('input[aria-label="검색어"]').count()); i++) { await m.keyboard.press("Control+k"); await m.waitForTimeout(800); }
    await m.getByRole("radio", { name: "모든 워크스페이스" }).click();
    await m.locator('input[aria-label="검색어"]').fill(WORD);
    await m.getByLabel("AI 답변 사용").check();
    await m.locator("[data-search-ai-ask]").click();
    const ans = m.locator("[data-search-ai-answer]");
    await ans.waitFor({ timeout: 30000 });
    assert.match(await ans.innerText(), /A 근거/);
    await ans.locator('[data-answer-private="readers-differ"]').waitFor({ timeout: 15000 });
    assert.equal(await ans.locator("[data-answer-insert]").count(), 0);
    assert.ok(!(await rest(`pages?id=eq.${pB3.id}&select=content`))[0].content.some((x) => JSON.stringify(x).includes("AI 답변")));
  });

  await b.close();
  for (const w of [A, B, D, E]) await rest(`workspaces?id=eq.${w}`, { method: "DELETE" });
  await rest(`workspaces?name=eq.${encodeURIComponent("범위X(합성)")}`, { method: "DELETE" });
  console.log(results.join("\n"));
  const ok = results.filter((x) => x.startsWith("ok")).length;
  console.log(`\n${ok}/${results.filter((x) => /^(ok|FAIL)/.test(x)).length} passed`);
  process.exit(results.some((x) => /^(FAIL|pageerror)/.test(x)) ? 1 : 0);
})().catch((e) => { console.error("CRASH", e); process.exit(2); });
