/* eslint-disable @typescript-eslint/no-require-imports -- plain Node script, run with `node` */
/**
 * Opt-in AI search answer + "이 페이지에서 찾기/질문" (subtree-only chat) + answer insertion rules.
 * The dev server must run with NEWTION_AI_STUB=1 (canned reply that echoes the text it would send,
 * never active in production builds). LOCAL Supabase + synthetic users only. Run e2e/reset-local.sh first.
 *   APP=http://localhost:3129 SB_URL=http://127.0.0.1:54321 SB_ANON=<local> SB_SERVICE=<local> node e2e/ai-search.cjs
 */
const { chromium } = require("playwright");
const { execFileSync } = require("node:child_process");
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
async function openSearch(p) {
  const input = p.locator('input[aria-label="검색어"]');
  for (let i = 0; i < 20 && !(await input.isVisible()); i++) {
    await p.keyboard.press("Control+k");
    await input.waitFor({ timeout: 1500 }).catch(() => {});
  }
  await input.waitFor();
}
const id = () => "b" + Math.random().toString(36).slice(2, 8);
const para = (text) => ({ id: id(), type: "paragraph", props: {}, content: [{ type: "text", text, styles: {} }], children: [] });
const WORD = "산딸기잼";
const SECRET_EVENT = "비밀치과예약";

(async () => {
  const ws = await rest("workspaces?select=id,name,created_by");
  const notes = ws.find((w) => w.name === "개인 노트(합성)");
  const shared = ws.find((w) => w.name === "Dot 공유(합성)");
  const users = await rest("profiles?select=id,email");
  const uid = (e) => users.find((u) => u.email === e).id;
  const minsuId = uid("minsu@example.test");
  psql(`delete from public.ai_usage where user_id = '${minsuId}'`);
  const mk = async (w, title, content, extra = {}) => (await rest("pages", { method: "POST", body: { workspace_id: w.id, kind: "doc", title, content, created_by: w.created_by, updated_by: w.created_by, position: 60, ...extra } }))[0];

  // parent (with a private main-calendar block) > child > grandchild; a sibling outside the subtree.
  const parent = await mk(notes, "질문 부모(합성)", [para(`부모 본문 ${WORD}`), { id: id(), type: "mainCalendar", props: {}, children: [] }]);
  const child = await mk(notes, "질문 자식(합성)", [para(`자식에 ${WORD} 만드는 법`)], { parent_id: parent.id });
  await mk(notes, "질문 손자(합성)", [para(`손자 ${WORD} 보관`)], { parent_id: child.id });
  await mk(notes, `질문 형제(합성)`, [para(`형제 ${WORD} 판매`)]);
  const linkHost = await mk(notes, "링크 담은 문서(합성)", [para("아래는 하위 페이지 링크"), { id: id(), type: "pageLink", props: { data: JSON.stringify({ pageId: child.id }) }, children: [] }]);
  await mk(shared, "공유 공간 잼(합성)", [para(`공유 ${WORD}`)]);
  // minsu's private main calendar event: must never reach the model or other users.
  const [cal] = await rest("calendars", { method: "POST", body: { owner_id: minsuId, kind: "main" } }).catch(async () => rest(`calendars?owner_id=eq.${minsuId}&select=id`));
  await rest("calendar_events", { method: "POST", body: { calendar_id: cal.id, title: SECRET_EVENT, start_date: "2026-12-10", end_date: "2026-12-10" } });

  const b = await chromium.launch();
  const m = await login(b, "minsu@example.test");
  const aiRequests = [];
  m.on("request", (r) => { if (r.url().includes("/api/search-ai")) aiRequests.push(r.url()); });

  await check("검색 AI는 기본 꺼짐, 켜면 외부 전송 안내, 누르기 전엔 요청 없음", async () => {
    await m.goto(`${APP}/w/${notes.id}/p/${parent.id}`);
    await m.waitForSelector(".bn-editor", { timeout: 30000 });
    await openSearch(m);
    const box = m.getByLabel("AI 답변 사용");
    assert.equal(await box.isChecked(), false);
    await m.locator('input[aria-label="검색어"]').fill(WORD);
    await box.check();
    assert.match(await m.locator("[data-search-ai-notice]").innerText(), /Anthropic/);
    await m.waitForTimeout(500);
    assert.equal(aiRequests.length, 0);
  });
  await check("이 워크스페이스 AI 답변: 근거는 내 문서, 같은 공간이라 현재 페이지에 넣기 가능", async () => {
    await m.locator("[data-search-ai-ask]").click();
    const ans = m.locator("[data-search-ai-answer]");
    await ans.waitFor({ timeout: 30000 });
    const t = await ans.innerText();
    assert.match(t, /질문 자식\(합성\)/);
    assert.ok(!t.includes("공유 공간 잼"), t);
    assert.ok(!t.includes(SECRET_EVENT), "private calendar event sent to AI");
    await ans.locator("[data-answer-insert]").click();
    await ans.locator("[data-answer-inserted]").waitFor();
    await m.keyboard.press("Escape");
    await m.locator(".bn-editor", { hasText: `AI 답변: ${WORD}` }).waitFor({ timeout: 10000 });
  });
  await check("모든 워크스페이스 AI 답변: 다른 공간 근거 → 본문에 못 넣고 나만 보는 미리보기", async () => {
    await openSearch(m);
    await m.getByRole("radio", { name: "모든 워크스페이스" }).click();
    await m.locator('input[aria-label="검색어"]').fill(WORD);
    await m.getByLabel("AI 답변 사용").check();
    await m.locator("[data-search-ai-ask]").click();
    const ans = m.locator("[data-search-ai-answer]");
    await ans.waitFor({ timeout: 30000 });
    assert.match(await ans.innerText(), /공유 공간 잼/);
    // 개인 노트의 뷰어는 Dot 공유 멤버가 아님 → 독자 범위가 달라 넣기 금지
    await ans.locator('[data-answer-private="readers-differ"]').waitFor({ timeout: 15000 });
    assert.equal(await ans.locator("[data-answer-insert]").count(), 0);
    assert.match(await ans.locator("[data-answer-private]").innerText(), /근거 문서를 볼 수 없는 사람/);
    await m.keyboard.press("Escape");
  });

  await check("사이드바 우클릭 '이 페이지에서 찾기/질문': 하위 페이지만 근거, 형제·비공개 일정 제외", async () => {
    await m.locator("aside, nav").getByText("질문 부모(합성)", { exact: true }).first().click({ button: "right" });
    await m.getByText("이 페이지에서 찾기/질문").click();
    await m.locator(`[data-ask-root="${parent.id}"]`).waitFor({ timeout: 10000 });
    await m.locator('textarea[placeholder="문서에 대해 물어보세요…"]').fill(`${WORD} 정리해줘`);
    await m.keyboard.press("Enter");
    const bubble = m.locator('[data-chat-role="assistant"]', { hasText: "[테스트 응답]" }).last();
    await bubble.waitFor({ timeout: 30000 });
    const t = await bubble.innerText();
    assert.match(t, /질문 부모\(합성\).*질문 자식\(합성\).*질문 손자\(합성\)/s);
    assert.ok(!t.includes("질문 형제"), t);
    assert.ok(!t.includes(SECRET_EVENT), "private calendar event sent to AI");
    await m.locator("[data-answer-insert]").last().click();
    await m.locator("[data-answer-inserted]").last().waitFor();
    await m.getByTitle("닫기").last().click();
  });
  await check("본문 페이지 링크 우클릭 → 그 페이지 아래로 범위 지정", async () => {
    await m.goto(`${APP}/w/${notes.id}/p/${linkHost.id}`);
    const link = m.locator(`.nb-pagelink[data-page-id="${child.id}"] a`);
    await link.waitFor({ timeout: 30000 });
    await link.click({ button: "right" });
    await m.getByRole("menuitem", { name: /이 페이지에서 찾기/ }).click();
    await m.locator(`[data-ask-root="${child.id}"]`).waitFor({ timeout: 10000 });
    await m.getByTitle("닫기").last().click();
  });
  await check("사용량 기록: search-ai 2건, page-ask 1건 (내용 없이 개수만)", async () => {
    const rows = psql(`select feature || ':' || count(*) from public.ai_usage where user_id='${minsuId}' group by feature order by feature`);
    assert.equal(rows.replace(/\n/g, ","), "page-ask:1,search-ai:2");
  });

  const v = await login(b, "viewer@example.test");
  await check("뷰어: AI 답변은 볼 수 있지만 읽기 전용이라 넣기 없음", async () => {
    await v.goto(`${APP}/w/${notes.id}/p/${parent.id}`);
    await v.waitForSelector(".bn-editor", { timeout: 30000 });
    await openSearch(v);
    await v.locator('input[aria-label="검색어"]').fill(WORD);
    await v.getByLabel("AI 답변 사용").check();
    await v.locator("[data-search-ai-ask]").click();
    const ans = v.locator("[data-search-ai-answer]");
    await ans.waitFor({ timeout: 30000 });
    await ans.locator('[data-answer-private="read-only"]').waitFor({ timeout: 15000 });
    assert.equal(await ans.locator("[data-answer-insert]").count(), 0);
    assert.match(await ans.locator("[data-answer-private]").innerText(), /편집할 권한/);
    assert.ok(!(await ans.innerText()).includes(SECRET_EVENT));
  });

  const o = await login(b, "outsider@example.test");
  await check("외부인: 민수 워크스페이스·페이지를 지정해도 근거 0건 (API 직접)", async () => {
    const call = (body) => o.evaluate(async (bd) => (await fetch("/api/search-ai", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(bd) })).json(), body);
    const a = await call({ query: WORD, scope: "workspace", workspaceId: notes.id });
    assert.deepEqual(a.sources, []);
    const c = await call({ query: WORD, scope: "page", rootId: parent.id });
    assert.deepEqual(c.sources, []);
    const all = await call({ query: WORD, scope: "all" });
    assert.ok(!JSON.stringify(all).includes("질문"), JSON.stringify(all).slice(0, 200));
    const chat = await o.evaluate(async (bd) => { const r = await fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(bd) }); return r.status; },
      { workspaceId: notes.id, pageId: parent.id, scope: "tree", purpose: "page-ask", messages: [{ role: "user", content: "hi" }] });
    assert.equal(chat, 403);
  });
  await check("로그인 없이 호출하면 401", async () => {
    const r = await fetch(`${APP}/api/search-ai`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query: WORD, scope: "all" }) });
    assert.equal(r.status, 401);
  });

  psql(`delete from public.ai_usage where user_id = '${minsuId}'`);
  await b.close();
  console.log(results.join("\n"));
  const ok = results.filter((x) => x.startsWith("ok")).length;
  console.log(`\n${ok}/${results.filter((x) => /^(ok|FAIL)/.test(x)).length} passed`);
  process.exit(results.some((x) => /^(FAIL|pageerror)/.test(x)) ? 1 : 0);
})().catch((e) => { console.error("CRASH", e); process.exit(2); });
