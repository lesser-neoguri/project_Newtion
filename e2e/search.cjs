/* eslint-disable @typescript-eslint/no-require-imports -- plain Node script, run with `node` */
/**
 * Basic search (no AI): this workspace / all my workspaces / under this page, body snippets,
 * and no results from workspaces the user does not belong to. LOCAL Supabase + synthetic users only.
 *   APP=http://localhost:3129 SB_URL=http://127.0.0.1:54321 SB_SERVICE=<local> node e2e/search.cjs
 * Run e2e/reset-local.sh first.
 */
const { chromium } = require("playwright");
const assert = require("node:assert/strict");

const APP = process.env.APP || "http://localhost:3129";
const SB = process.env.SB_URL || "http://127.0.0.1:54321";
const SERVICE = process.env.SB_SERVICE;
const PW = "Synthetic!2026";
if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(SB) || !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(APP)) throw new Error("refusing: local only");

const results = [];
async function check(name, fn) {
  try { await fn(); results.push(`ok   ${name}`); }
  catch (e) { results.push(`FAIL ${name}: ${String(e.message).split("\n").slice(0, 4).join(" / ").slice(0, 400)}`); }
}
async function rest(path, { method = "GET", body } = {}) {
  const r = await fetch(`${SB}/rest/v1/${path}`, {
    method, headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json", Prefer: "return=representation" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`${r.status} ${t}`);
  return t ? JSON.parse(t) : null;
}
async function login(b, email) {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 860 } });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => results.push(`pageerror ${e.message.slice(0, 160)}`));
  await p.goto(`${APP}/login`);
  await p.fill("input[type=email]", email);
  await p.fill("input[type=password]", PW);
  await p.getByRole("button", { name: "로그인", exact: true }).click();
  await p.waitForURL(/\/w(\/|$|\?)/, { timeout: 90000 });
  return p;
}
const para = (text) => [{ id: "b" + Math.random().toString(36).slice(2, 8), type: "paragraph", props: {}, content: [{ type: "text", text, styles: {} }], children: [] }];
const WORD = "보리수열매";

async function openSearch(p) {
  const input = p.locator('input[aria-label="검색어"]');
  await p.locator("main, [data-sidebar], body").first().waitFor();
  for (let i = 0; i < 20 && !(await input.isVisible()); i++) {
    await p.keyboard.press("Control+k"); // retried until the page has hydrated
    await input.waitFor({ timeout: 1500 }).catch(() => {});
  }
  await input.waitFor();
}
/** Wait until the query has finished (results replaced, not the recent-pages list). */
async function settled(p) {
  await p.waitForTimeout(50);
  await p.locator('[data-search-results][aria-busy="false"]').waitFor({ timeout: 15000 });
}
const titles = async (p) => (await p.locator("[data-search-results] [data-result]").allInnerTexts()).map((t) => t.split("\n")[0].trim());

(async () => {
  const ws = await rest("workspaces?select=id,name,created_by");
  const notes = ws.find((w) => w.name === "개인 노트(합성)");
  const shared = ws.find((w) => w.name === "Dot 공유(합성)");
  const users = await rest("profiles?select=id,email");
  const outsider = users.find((u) => u.email === "outsider@example.test");
  const mk = async (w, title, content, extra = {}) => (await rest("pages", { method: "POST", body: { workspace_id: w.id, kind: "doc", title, content, created_by: w.created_by, updated_by: w.created_by, position: 50, ...extra } }))[0];

  const parent = await mk(notes, "검색 부모(합성)", para("부모 본문"));
  const child = await mk(notes, "검색 자식(합성)", para(`회의 메모: 오늘 ${WORD} 수확 계획을 이야기했다`), { parent_id: parent.id });
  await mk(notes, "검색 손자(합성)", para(`깊은 곳 ${WORD}`), { parent_id: child.id });
  await mk(notes, `검색 형제 ${WORD}(합성)`, para("본문 없음"));
  await mk(notes, "검색 휴지통(합성)", para(`${WORD} 지움`), { archived_at: new Date().toISOString() });
  const sharedPage = await mk(shared, "검색 공유(합성)", para(`공유 ${WORD}`));
  const [ows] = await rest("workspaces", { method: "POST", body: { name: "외부인 공간(합성)", created_by: outsider.id, icon: "📁" } });
  await rest("workspace_members", { method: "POST", body: { workspace_id: ows.id, user_id: outsider.id, role: "owner" } });
  await mk({ id: ows.id, created_by: outsider.id }, "외부인 비밀(합성)", para(`비밀 ${WORD}`));

  const b = await chromium.launch();
  const m = await login(b, "minsu@example.test");

  await check("이 워크스페이스: 제목·본문 일치, 휴지통·다른 워크스페이스 제외, 제목 일치 먼저", async () => {
    await m.goto(`${APP}/w/${notes.id}`);
    await openSearch(m);
    await m.locator('input[aria-label="검색어"]').fill(WORD);
    await settled(m);
    const t = await titles(m);
    assert.deepEqual([...t].sort(), ["검색 손자(합성)", "검색 자식(합성)", `검색 형제 ${WORD}(합성)`].sort(), t.join("|"));
    assert.equal(t[0], `검색 형제 ${WORD}(합성)`);
  });
  await check("본문 일치는 미리보기에 검색어 강조", async () => {
    const row = m.locator(`[data-result="${child.id}"]`);
    assert.match(await row.locator("[data-snippet]").innerText(), /수확 계획/);
    assert.equal(await row.locator("[data-snippet] mark").innerText(), WORD);
  });
  await check("모든 워크스페이스: 소속된 공유 공간 포함(이름 표시), 외부인 공간 제외", async () => {
    await m.getByRole("radio", { name: "모든 워크스페이스" }).click();
    await m.locator(`[data-result="${sharedPage.id}"]`).waitFor({ timeout: 10000 });
    const t = await titles(m);
    assert.ok(!t.some((x) => x.includes("외부인")), t.join("|"));
    assert.ok(!t.some((x) => x.includes("휴지통")), t.join("|"));
    assert.equal(await m.locator(`[data-result="${sharedPage.id}"] [data-ws]`).innerText(), "Dot 공유(합성)");
  });
  await check("다른 워크스페이스 결과를 누르면 그 워크스페이스의 페이지로 이동", async () => {
    await m.locator(`[data-result="${sharedPage.id}"]`).click();
    await m.waitForURL(new RegExp(`/w/${shared.id}/p/${sharedPage.id}`), { timeout: 15000 });
  });
  await check("페이지에서 열면 '이 페이지 아래' 범위: 하위 페이지만 (형제 제외)", async () => {
    await m.goto(`${APP}/w/${notes.id}/p/${parent.id}`);
    await m.waitForSelector(".bn-editor", { timeout: 20000 });
    await openSearch(m);
    await m.getByRole("radio", { name: /이 페이지 아래/ }).click();
    await m.locator('input[aria-label="검색어"]').fill(WORD);
    await m.locator(`[data-result="${child.id}"]`).waitFor({ timeout: 10000 });
    await settled(m);
    assert.deepEqual((await titles(m)).sort(), ["검색 손자(합성)", "검색 자식(합성)"]);
  });
  await check("Tab으로 범위 전환 (키보드)", async () => {
    const input = m.locator('input[aria-label="검색어"]');
    await input.focus();
    const before = await m.locator('[role="radio"][aria-checked="true"]').innerText();
    await m.keyboard.press("Tab");
    const after = await m.locator('[role="radio"][aria-checked="true"]').innerText();
    assert.notEqual(before, after);
    assert.equal(await input.evaluate((el) => el === document.activeElement), true);
    await m.keyboard.press("Escape");
  });

  const o = await login(b, "outsider@example.test");
  await check("외부인: 모든 워크스페이스로 찾아도 자기 공간 결과만", async () => {
    await o.goto(`${APP}/w/${ows.id}`);
    await openSearch(o);
    await o.getByRole("radio", { name: "모든 워크스페이스" }).click();
    await o.locator('input[aria-label="검색어"]').fill(WORD);
    await settled(o);
    assert.deepEqual(await titles(o), ["외부인 비밀(합성)"]);
  });
  await check("외부인: RPC로 민수 워크스페이스·페이지를 지정해도 0건", async () => {
    const t =await (await fetch(`${SB}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: SERVICE, "Content-Type": "application/json" }, body: JSON.stringify({ email: "outsider@example.test", password: PW }) })).json();
    const call = async (body) => (await fetch(`${SB}/rest/v1/rpc/search_pages`, { method: "POST", headers: { apikey: SERVICE, Authorization: `Bearer ${t.access_token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) })).json();
    assert.deepEqual(await call({ p_query: WORD, p_workspace: notes.id }), []);
    assert.deepEqual(await call({ p_query: WORD, p_root: parent.id }), []);
    const anon = await fetch(`${SB}/rest/v1/rpc/search_pages`, { method: "POST", headers: { apikey: process.env.SB_ANON || SERVICE, "Content-Type": "application/json" }, body: JSON.stringify({ p_query: WORD }) });
    if (process.env.SB_ANON) assert.equal(anon.status, 401);
  });

  await b.close();
  console.log(results.join("\n"));
  const ok = results.filter((x) => x.startsWith("ok")).length;
  console.log(`\n${ok}/${results.filter((x) => /^(ok|FAIL)/.test(x)).length} passed`);
  process.exit(results.some((x) => /^(FAIL|pageerror)/.test(x)) ? 1 : 0);
})().catch((e) => { console.error("CRASH", e); process.exit(2); });
