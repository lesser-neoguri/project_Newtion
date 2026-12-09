/* eslint-disable @typescript-eslint/no-require-imports -- plain Node script, run with `node` */
/**
 * Progress-sharing board through the real app (LOCAL stack, synthetic users/data).
 *   APP=http://localhost:3125 SB_URL=http://127.0.0.1:54321 SB_SERVICE=<local> node e2e/progress-board.cjs
 * Run e2e/reset-local.sh first.
 */
const { chromium } = require("playwright");
const assert = require("node:assert/strict");
const APP = process.env.APP || "http://localhost:3125";
const SB = process.env.SB_URL || "http://127.0.0.1:54321";
const SERVICE = process.env.SB_SERVICE;
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(SB)) throw new Error("local stack only");

const results = [];
async function check(name, fn) {
  try { await fn(); results.push(`ok   ${name}`); } catch (e) { results.push(`FAIL ${name}: ${String(e.message).replace(/\s+/g, " ").slice(0, 400)}`); }
}
const H = { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json", Prefer: "return=representation" };
const rest = async (path, init = {}) => (await fetch(`${SB}/rest/v1/${path}`, { headers: H, ...init })).json();
async function login(b, email) {
  // wide enough for all six columns side by side (dragging to an off-screen column needs auto-scroll)
  const ctx = await b.newContext({ viewport: { width: 1900, height: 900 } });
  const p = await ctx.newPage();
  p.reactErrors = [];
  p.on("console", (m) => { if (m.type() === "error" && /same key|Warning:/.test(m.text())) p.reactErrors.push(m.text().slice(0, 120)); });
  await p.goto(`${APP}/login`);
  await p.fill("input[type=email]", email);
  await p.fill("input[type=password]", "Synthetic!2026");
  await p.click('button:has-text("로그인")');
  await p.waitForURL(/\/w(\/|$|\?)/, { timeout: 90000 });
  return p;
}
const column = (p, name) => p.locator("div.w-64", { has: p.locator(`span:text-is("${name}")`) }).first();
const card = (p, title) => p.locator(`a:has-text("${title}")`).first();
/** The board's own HTML5 drag handlers, without depending on both ends being on screen at once. */
async function dragByEvents(p, from, to) {
  const dt = await p.evaluateHandle(() => new DataTransfer());
  await from.dispatchEvent("dragstart", { dataTransfer: dt });
  await to.dispatchEvent("dragover", { dataTransfer: dt });
  await to.dispatchEvent("drop", { dataTransfer: dt });
  await from.dispatchEvent("dragend", { dataTransfer: dt });
}

(async () => {
  const ws = await rest("workspaces?select=id,name");
  const shared = ws.find((w) => w.name === "Dot 공유(합성)");
  const notes = ws.find((w) => w.name === "개인 노트(합성)");
  const b = await chromium.launch();
  const m = await login(b, "minsu@example.test");
  let boardUrl, cardId;

  await check("범용 템플릿에 '진행 공유 보드' (게임 기능 꺼진 워크스페이스에서도)", async () => {
    await m.goto(`${APP}/w/${notes.id}`);
    await m.getByRole("button", { name: "템플릿", exact: true }).click();
    await m.locator('button:has-text("진행 공유 보드")').first().waitFor();
    await m.keyboard.press("Escape");
  });
  await check("Dot 공유 워크스페이스에서 템플릿으로 보드 생성 (편집자 민수)", async () => {
    await m.goto(`${APP}/w/${shared.id}`);
    await m.getByRole("button", { name: "템플릿", exact: true }).click();
    await m.locator('button:has-text("진행 공유 보드")').first().click();
    await m.locator('button:has-text("이 템플릿 사용하기")').click();
    await m.waitForURL(/\/p\//);
    boardUrl = m.url();
    await column(m, "할 일").waitFor({ timeout: 15000 });
    for (const c of ["할 일", "진행 중", "확인 필요", "막힘", "완료"]) assert.equal(await column(m, c).count(), 1, c);
  });
  await check("카드를 '할 일' → '진행 중'으로 끌기 → 상태 저장 + 카드에 최근 기록", async () => {
    await card(m, "예시: 자료 조사").dragTo(column(m, "진행 중"));
    await column(m, "진행 중").locator('a:has-text("예시: 자료 조사")').waitFor({ timeout: 8000 });
    const [row] = await rest(`pages?title=eq.${encodeURIComponent("예시: 자료 조사")}&select=id,properties`);
    cardId = row.id;
    assert.equal(row.properties.status, "doing");
    // the newest log line replaces "카드를 만들었어요" as soon as the change is logged (realtime)
    await column(m, "진행 중").locator('a:has-text("예시: 자료 조사") [data-progress]', { hasText: "상태: 할 일 → 진행 중" }).waitFor({ timeout: 8000 });
  });
  await check("카드 기록은 카드 내용과 분리 (DB: 카드 properties엔 상태만, 기록은 별도 행)", async () => {
    const [row] = await rest(`pages?id=eq.${cardId}&select=properties,content`);
    assert.deepEqual(Object.keys(row.properties).sort(), ["priority", "status"]);
    const log = await rest(`row_progress?row_id=eq.${cardId}&select=kind,prop_id&order=created_at`);
    assert.deepEqual(log.map((x) => x.kind + ":" + (x.prop_id ?? "")), ["created:", "change:status"]);
  });

  const d = await login(b, "dot@example.test");
  await check("Dot: 카드 페이지에서 진행 기록 보기(민수의 변경) + 메모 남기기", async () => {
    await d.goto(`${APP}/w/${shared.id}/p/${cardId}`);
    const log = d.locator('section[aria-label="진행 기록"]');
    await log.waitFor({ timeout: 15000 });
    await log.locator("li", { hasText: "상태: 할 일 → 진행 중" }).waitFor();
    const crumbs = await d.locator("header nav a").allInnerTexts();
    assert.equal(crumbs.filter((t) => t.includes("진행 공유 보드")).length, 1, `breadcrumb: ${crumbs.join(" > ")}`);
    assert.match(await log.locator("li", { hasText: "상태: 할 일 → 진행 중" }).innerText(), /minsu\(합성\)/);
    await log.locator('textarea[aria-label="진행 기록 입력"]').fill("합성: 자료 3건 모음, 검토 부탁");
    await log.locator('textarea[aria-label="진행 기록 입력"]').press("Enter");
    await log.locator("li", { hasText: "합성: 자료 3건 모음" }).waitFor({ timeout: 8000 });
  });
  await check("민수 보드: Dot 메모가 실시간으로 카드 최근 기록에 반영", async () => {
    await m.goto(boardUrl);
    await column(m, "진행 중").locator('a:has-text("예시: 자료 조사") [data-progress]', { hasText: "합성: 자료 3건 모음" }).waitFor({ timeout: 10000 });
  });
  await check("담당·기한 변경도 기록, 기한 지나면 카드에 '기한 지남'", async () => {
    const dot = (await rest("profiles?select=id,email")).find((x) => x.email === "dot@example.test");
    // as minsu through the app's RPC (same path as the property cell)
    const t = await (await fetch(`${SB}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: SERVICE, "Content-Type": "application/json" }, body: JSON.stringify({ email: "minsu@example.test", password: "Synthetic!2026" }) })).json();
    const rpc = (key, value) => fetch(`${SB}/rest/v1/rpc/set_row_property`, { method: "POST", headers: { apikey: SERVICE, Authorization: `Bearer ${t.access_token}`, "Content-Type": "application/json" }, body: JSON.stringify({ p_page: cardId, p_key: key, p_value: value }) });
    assert.equal((await rpc("assignee", dot.id)).status, 204);
    assert.equal((await rpc("due", "2026-12-01")).status, 204);
    await column(m, "진행 중").locator('a:has-text("예시: 자료 조사") [data-overdue]').waitFor({ timeout: 10000 });
    await d.reload();
    const log = d.locator('section[aria-label="진행 기록"]');
    await log.locator("li", { hasText: "담당: 없음 → dot(합성)" }).waitFor({ timeout: 10000 });
    await log.locator("li", { hasText: "기한: 없음 → 12월 1일" }).waitFor();
  });
  await check("완료로 옮기면 '기한 지남' 표시 사라짐", async () => {
    await dragByEvents(m, card(m, "예시: 자료 조사"), column(m, "완료"));
    await column(m, "완료").locator('a:has-text("예시: 자료 조사")').waitFor({ timeout: 8000 });
    await m.waitForTimeout(500);
    assert.equal(await column(m, "완료").locator('a:has-text("예시: 자료 조사") [data-overdue]').count(), 0);
  });
  await check("키보드: Alt+← 로 옆 열(막힘)로, Alt+→ 로 다시 완료로 (포커스 유지, 기록 남음)", async () => {
    const c = column(m, "완료").locator('a:has-text("예시: 자료 조사")');
    await c.focus();
    await m.keyboard.press("Alt+ArrowLeft");
    await column(m, "막힘").locator('a:has-text("예시: 자료 조사")').waitFor({ timeout: 8000 });
    await m.waitForTimeout(400);
    assert.equal(await m.evaluate((id) => document.activeElement?.getAttribute("data-row-id") === id, cardId), true, "focus kept on card");
    const [mid] = await rest(`pages?id=eq.${cardId}&select=properties`);
    assert.notEqual(mid.properties.status, "done");
    await m.keyboard.press("Alt+ArrowRight");
    await column(m, "완료").locator('a:has-text("예시: 자료 조사")').waitFor({ timeout: 8000 });
    await m.waitForTimeout(800);
    const [row] = await rest(`pages?id=eq.${cardId}&select=properties`);
    assert.equal(row.properties.status, "done");
    const log = await rest(`row_progress?row_id=eq.${cardId}&prop_id=eq.status&select=to_value&order=created_at.desc&limit=2`);
    assert.deepEqual(log.map((x) => x.to_value), ["done", mid.properties.status]);
  });
  await check("서버 권한: 외부인을 담당자로 지정하면 거부, 값은 그대로", async () => {
    const outsider = (await rest("profiles?select=id,email")).find((x) => x.email === "outsider@example.test");
    const t = await (await fetch(`${SB}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: SERVICE, "Content-Type": "application/json" }, body: JSON.stringify({ email: "minsu@example.test", password: "Synthetic!2026" }) })).json();
    const r = await fetch(`${SB}/rest/v1/rpc/set_row_property`, { method: "POST", headers: { apikey: SERVICE, Authorization: `Bearer ${t.access_token}`, "Content-Type": "application/json" }, body: JSON.stringify({ p_page: cardId, p_key: "assignee", p_value: outsider.id }) });
    assert.equal(r.status, 400);
    assert.match(JSON.stringify(await r.json()), /member/);
    const [row] = await rest(`pages?id=eq.${cardId}&select=properties`);
    assert.notEqual(row.properties.assignee, outsider.id);
  });
  await check("담당별 보드 뷰: Dot 열에 카드", async () => {
    await m.locator('button:has-text("담당별")').click();
    await column(m, "dot(합성)").locator('a:has-text("예시: 자료 조사")').waitFor({ timeout: 8000 });
  });

  const o = await login(b, "outsider@example.test");
  await check("외부인: 보드·카드 접근 불가", async () => {
    await o.goto(`${APP}/w/${shared.id}/p/${cardId}`);
    await o.waitForSelector("text=접근할 수 없습니다", { timeout: 30000 });
  });
  await check("기존 데이터베이스(진행 기록 미사용)에는 기록 패널 없음", async () => {
    const [anyRow] = await rest(`pages?kind=eq.row&title=eq.${encodeURIComponent("예시: 이번 주 할 일 정리")}&select=id`);
    assert.ok(anyRow, "template row exists");
    // a database without progressLog: plain database created through the gallery
    await m.goto(`${APP}/w/${shared.id}`);
    await m.getByRole("button", { name: "템플릿", exact: true }).click();
    await m.locator('button:has-text("빈 데이터베이스")').first().click();
    await m.locator('button:has-text("이 템플릿 사용하기")').click();
    await m.waitForURL(/\/p\//);
    await m.locator('button:has-text("새로 만들기")').first().click();
    await m.waitForURL(/\/p\//);
    await m.waitForSelector(".bn-editor");
    await m.waitForTimeout(1500);
    assert.equal(await m.locator('section[aria-label="진행 기록"]').count(), 0);
  });
  await check("React 경고 없음", async () => assert.deepEqual([...m.reactErrors, ...d.reactErrors], []));

  await b.close();
  console.log(results.join("\n"));
  console.log(`\n${results.filter((x) => x.startsWith("ok")).length}/${results.length} passed`);
  process.exit(results.some((x) => x.startsWith("FAIL")) ? 1 : 0);
})().catch((e) => { console.error("CRASH", e); process.exit(2); });
