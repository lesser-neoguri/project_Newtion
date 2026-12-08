/* eslint-disable @typescript-eslint/no-require-imports -- plain Node script, run with `node` */
/**
 * Main calendar through the real editor (LOCAL stack, synthetic users and events only).
 *   APP=http://localhost:3125 SB_URL=http://127.0.0.1:54321 SB_SERVICE=<local> node e2e/main-calendar.cjs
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
async function token(email) {
  const r = await fetch(`${SB}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: SERVICE, "Content-Type": "application/json" }, body: JSON.stringify({ email, password: "Synthetic!2026" }) });
  return (await r.json()).access_token;
}
async function login(b, email, opts = {}) {
  const ctx = await b.newContext({ viewport: { width: 1200, height: 900 }, ...opts });
  const p = await ctx.newPage();
  p.calendarPayloads = [];
  p.reactErrors = [];
  p.on("console", (msg) => { if (msg.type() === "error" && /same key|Warning:/.test(msg.text())) p.reactErrors.push(msg.text().slice(0, 120)); });
  p.on("response", async (r) => {
    if (r.url().includes("/rest/v1/calendar_events")) { try { p.calendarPayloads.push(await r.text()); } catch {} }
  });
  await p.goto(`${APP}/login`);
  await p.fill("input[type=email]", email);
  await p.fill("input[type=password]", "Synthetic!2026");
  await p.click('button:has-text("로그인")');
  await p.waitForURL(/\/w(\/|$|\?)/, { timeout: 90000 });
  return p;
}
async function open(p, page) {
  await p.goto(`${APP}/w/${page.workspace_id}/p/${page.id}`);
  await p.waitForSelector(".bn-editor");
  await p.waitForTimeout(1500);
}
async function slash(p, query, title) {
  await p.locator(".bn-block-content").last().click();
  await p.keyboard.press("End");
  await p.keyboard.press("Enter");
  await p.keyboard.type("/" + query);
  await p.waitForTimeout(600);
  await p.locator(".bn-suggestion-menu-item", { hasText: title }).first().click();
}
const mainBlocks = (p) => p.locator('[data-content-type="mainCalendar"]');
/** Form → "다음: 확인" → confirmation panel → 저장 */
async function confirmSave(scope) {
  await scope.locator('.nb-cal-form button:has-text("다음: 확인")').click();
  await scope.locator('section[aria-label="저장 전 확인"] button:has-text("저장")').click();
}
async function addEvent(scope, { title, date, endDate, allDay = true, start, end, tentative = false, target }) {
  await scope.locator('button:has-text("+ 일정")').first().click();
  const form = scope.locator(".nb-cal-form");
  await form.locator('input[aria-label="일정 제목"]').fill(title);
  await form.locator('input[type=date]').nth(0).fill(date);
  if (endDate) await form.locator('input[type=date]').nth(1).fill(endDate);
  if (!allDay) {
    await form.locator('label:has-text("종일") input').uncheck();
    await form.locator('input[type=time]').nth(0).fill(start);
    if (end) await form.locator('input[type=time]').nth(1).fill(end);
  }
  if (tentative) await form.locator('label:has-text("후보") input').check();
  if (target) await form.locator('select[aria-label="저장할 캘린더"]').selectOption({ label: target });
  await confirmSave(scope);
  await scope.locator(".nb-cal-confirm").waitFor({ state: "detached", timeout: 8000 });
  await scope.locator(`[data-date="${date}"] .nb-cal-chip`, { hasText: title }).first().waitFor({ timeout: 8000 });
}
/** wait until the page's debounced save has gone through */
async function saved(p) {
  await p.waitForTimeout(2500);
  await p.locator("text=저장됨").first().waitFor({ timeout: 15000 });
}
const chipsOn = (scope, date, title) => scope.locator(`[data-date="${date}"] .nb-cal-chip`, { hasText: title });

(async () => {
  const pages = await rest("pages?select=id,title,workspace_id,content");
  const P = Object.fromEntries(pages.map((x) => [x.title, x]));
  const memo = P["회의 메모(합성)"], shared = P["공유 회의(합성)"], subPage = P["캘린더 먼저(합성)"];
  const subBefore = JSON.stringify(subPage.content);
  const b = await chromium.launch();
  const m = await login(b, "minsu@example.test");

  await check("/메인 캘린더 삽입 → 나만 보기 표시", async () => {
    await open(m, memo);
    await slash(m, "메인 캘린더", "메인 캘린더");
    await mainBlocks(m).first().waitFor({ timeout: 10000 });
    await m.locator(".nb-cal-private").first().waitFor();
    await saved(m);
  });
  await check("종일 3일 일정(해 넘김) 추가 → 각 날짜 칸에 한 번씩", async () => {
    const blk = mainBlocks(m).first();
    await addEvent(blk, { title: "합성 워크숍", date: "2026-12-30", endDate: "2027-01-01" });
    for (const d of ["2026-12-30", "2026-12-31"]) assert.equal(await chipsOn(blk, d, "합성 워크숍").count(), 1, d);
    await blk.locator('button[title="다음 달"]').click();
    assert.equal(await chipsOn(blk, "2027-01-01", "합성 워크숍").count(), 1);
    assert.equal(await chipsOn(blk, "2027-01-02", "합성 워크숍").count(), 0);
    await blk.locator('button[title="이전 달"]').click();
  });
  await check("자정 넘김 시간 일정(후보) 추가 → 두 날짜, 시작 23:30", async () => {
    const blk = mainBlocks(m).first();
    await addEvent(blk, { title: "합성 야간 배포", date: "2026-12-10", endDate: "2026-12-11", allDay: false, start: "23:30", end: "00:30", tentative: true });
    const c10 = chipsOn(blk, "2026-12-10", "합성 야간 배포");
    assert.equal(await c10.count(), 1);
    assert.match(await c10.innerText(), /23:30/);
    assert.equal(await chipsOn(blk, "2026-12-11", "합성 야간 배포").count(), 1);
    assert.ok((await c10.getAttribute("class")).includes("nb-tent"), "후보 표시");
  });
  await check("출처 태그 Newtion, 동기화 상태 없음(연결 안 됨)", async () => {
    const blk = mainBlocks(m).first();
    await blk.locator('[data-date="2026-12-30"]').click({ position: { x: 4, y: 4 } });
    const row = blk.locator(".nb-cal-row", { hasText: "합성 워크숍" });
    assert.deepEqual(await row.locator(".nb-cal-tag").allTextContents(), ["Newtion"]);
  });
  await check("다른 페이지(Dot 공유)에 메인 캘린더 → 같은 id, 같은 일정", async () => {
    await open(m, shared);
    await slash(m, "메인 캘린더", "메인 캘린더");
    const blk = mainBlocks(m).first();
    await chipsOn(blk, "2026-12-30", "합성 워크숍").waitFor({ timeout: 10000 });
    await saved(m);
    const [a] = await rest(`pages?id=eq.${memo.id}&select=content`);
    const [s] = await rest(`pages?id=eq.${shared.id}&select=content`);
    const ref = (c) => JSON.parse(c.find((x) => x.type === "mainCalendar").props.data);
    assert.equal(ref(a.content).ref, ref(s.content).ref);
    assert.ok(!JSON.stringify(s.content).includes("합성 워크숍"), "페이지 내용에 일정 데이터 없음");
    const cals = await rest("calendars?select=id");
    assert.equal(cals.length, 1, "메인 캘린더는 1개");
  });
  await check("한 페이지에 메인 블록 2개여도 일정은 블록마다 한 번 (중복 없음)", async () => {
    await slash(m, "메인 캘린더", "메인 캘린더");
    await m.waitForTimeout(1500);
    assert.equal(await mainBlocks(m).count(), 2);
    await chipsOn(mainBlocks(m).nth(1), "2026-12-30", "합성 워크숍").waitFor({ timeout: 8000 });
    await saved(m);
    for (let i = 0; i < 2; i++) assert.equal(await chipsOn(mainBlocks(m).nth(i), "2026-12-30", "합성 워크숍").count(), 1);
    const ev = await rest("calendar_events?select=id");
    assert.equal(ev.length, 2, "DB에도 2건뿐");
  });
  await check("한 블록에서 추가 → 다른 블록에 바로 반영", async () => {
    await addEvent(mainBlocks(m).nth(1), { title: "합성 점심", date: "2026-12-15" });
    await chipsOn(mainBlocks(m).nth(0), "2026-12-15", "합성 점심").waitFor({ timeout: 8000 });
  });

  // ---- other people ----
  const d = await login(b, "dot@example.test");
  await check("Dot: 공유 페이지에서 잠긴 자리만, 일정 제목·시간 없음", async () => {
    await open(d, shared);
    await d.locator(".nb-cal-lock").first().waitFor({ timeout: 10000 });
    const txt = await d.locator(".bn-editor").innerText();
    assert.match(txt, /님의 메인 캘린더예요\. 일정은 본인에게만 보여요/);
    assert.doesNotMatch(txt, /합성 워크숍|합성 야간 배포|합성 점심/);
    assert.ok(d.calendarPayloads.every((x) => !x.includes("합성")), "응답에 일정 데이터 없음");
  });
  await check("Dot: REST로 직접 조회해도 0건", async () => {
    const t = await token("dot@example.test");
    const r = await fetch(`${SB}/rest/v1/calendar_events?select=id`, { headers: { apikey: SERVICE, Authorization: `Bearer ${t}` } });
    assert.deepEqual(await r.json(), []);
  });
  const v = await login(b, "viewer@example.test");
  await check("viewer(같은 워크스페이스): 잠긴 자리만", async () => {
    await open(v, memo);
    await v.locator(".nb-cal-lock").first().waitFor({ timeout: 10000 });
    assert.doesNotMatch(await v.locator(".bn-editor").innerText(), /합성 워크숍/);
  });

  // ---- time zone ----
  await check("LA 시간대 브라우저에서도 23:30 그대로, 같은 날짜 칸", async () => {
    const la = await login(b, "minsu@example.test", { timezoneId: "America/Los_Angeles" });
    await open(la, memo);
    const blk = mainBlocks(la).first();
    const c = chipsOn(blk, "2026-12-10", "합성 야간 배포");
    await c.waitFor({ timeout: 10000 });
    assert.match(await c.innerText(), /23:30/);
    assert.equal(await blk.locator(".nb-cal-tz").innerText(), "Asia/Seoul");
  });

  // ---- tags + read-only feed (rows a future server sync would write; inserted here with the local service key) ----
  await check("Google 출처·동기화됨 / iCloud 구독(읽기 전용) 태그, 구독 일정은 편집 불가", async () => {
    const [cal] = await rest("calendars?select=id");
    await rest("calendar_events", { method: "POST", body: JSON.stringify([
      { calendar_id: cal.id, title: "합성 구글 회의", start_date: "2026-12-17", end_date: "2026-12-17", source: "google", sync_state: "synced", external_id: "synthetic-g-1" },
      { calendar_id: cal.id, title: "합성 iCloud 구독", start_date: "2026-12-17", end_date: "2026-12-17", source: "ics", sync_state: "readonly", external_id: "synthetic-ics-1" },
    ]) });
    await open(m, memo);
    const blk = mainBlocks(m).first();
    await chipsOn(blk, "2026-12-17", "합성 구글 회의").waitFor({ timeout: 10000 });
    await blk.locator('[data-date="2026-12-17"]').click({ position: { x: 4, y: 4 } });
    const g = blk.locator(".nb-cal-row", { hasText: "합성 구글 회의" });
    assert.deepEqual(await g.locator(".nb-cal-tag").allTextContents(), ["Google", "동기화됨"]);
    const i = blk.locator(".nb-cal-row", { hasText: "합성 iCloud 구독" });
    assert.deepEqual(await i.locator(".nb-cal-tag").allTextContents(), ["iCloud 구독"]);
    assert.equal(await i.isDisabled(), true);
    assert.equal(await g.isDisabled(), false);
  });

  // ---- conflict protection ----
  await check("두 탭 동시 수정: 늦은 저장은 덮어쓰지 않고 충돌 안내", async () => {
    const m2 = await login(b, "minsu@example.test");
    await open(m2, memo);
    const b1 = mainBlocks(m).first(), b2 = mainBlocks(m2).first();
    await b1.locator('[data-date="2026-12-15"]').click({ position: { x: 4, y: 4 } });
    await b2.locator('[data-date="2026-12-15"]').click({ position: { x: 4, y: 4 } });
    await b1.locator(".nb-cal-row", { hasText: "합성 점심" }).click();
    await b2.locator(".nb-cal-row", { hasText: "합성 점심" }).click();
    await b1.locator('input[aria-label="일정 제목"]').fill("합성 점심(탭1)");
    await confirmSave(b1);
    await b1.locator(".nb-cal-confirm").waitFor({ state: "detached" });
    await b2.locator('input[aria-label="일정 제목"]').fill("합성 점심(탭2)");
    await confirmSave(b2);
    await b2.locator('.nb-cal-err:has-text("다른 곳에서 먼저 바뀌었어요")').waitFor({ timeout: 8000 });
    const ev = await rest(`calendar_events?title=like.${encodeURIComponent("합성 점심%")}&select=title,version`);
    assert.deepEqual(ev.map((x) => x.title), ["합성 점심(탭1)"]);
  });

  // ---- sub calendar untouched / separate ----
  await check("기존 페이지 캘린더(서브): 자동 이동 없음, 내용 그대로, 메인과 분리", async () => {
    const [now] = await rest(`pages?id=eq.${subPage.id}&select=content`);
    assert.equal(JSON.stringify(now.content), subBefore);
    await open(m, subPage);
    const sub = m.locator('[data-content-type="calendar"]').first();
    await sub.locator(".nb-cal-scope", { hasText: "동기화하지 않아요" }).waitFor();
    await addEvent(sub, { title: "합성 서브 일정", date: "2026-12-20", target: "이 페이지 캘린더" });
    const ev = await rest(`calendar_events?title=eq.${encodeURIComponent("합성 서브 일정")}&select=id`);
    assert.equal(ev.length, 0, "서브 일정은 메인 테이블에 없음");
  });

  await check("React 경고 없음 (중복 key 등)", async () => assert.deepEqual(m.reactErrors, []));
  await b.close();
  console.log(results.join("\n"));
  console.log(`\n${results.filter((x) => x.startsWith("ok")).length}/${results.length} passed`);
  process.exit(results.some((x) => x.startsWith("FAIL")) ? 1 : 0);
})().catch((e) => { console.error("CRASH", e); process.exit(2); });
