/* eslint-disable @typescript-eslint/no-require-imports -- plain Node script, run with `node` */
/**
 * AI schedule add: the AI only proposes; the user checks date/time and the target calendar, then saves.
 * Covers: saved values, duplicate prevention (same proposal twice, double tap on 저장), read-only
 * (viewer, someone else's main calendar, API without login), privacy (only the sentence is sent; a
 * main-calendar save from a shared page writes nothing to the page and others can't read it),
 * usage recorded, and the whole flow by touch on an iPhone screen.
 * LOCAL stack + AI stub (NEWTION_AI_STUB=1) + synthetic users/events only. Run e2e/reset-local.sh first.
 */
const { chromium, devices } = require("playwright");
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
const psql = (sql) => execFileSync("docker", ["exec", "supabase_db_sbstack", "psql", "-U", "postgres", "-qtAc", sql]).toString().trim();
async function token(email) {
  const r = await fetch(`${SB}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: ANON, "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PW }) });
  return (await r.json()).access_token;
}
async function login(b, email, opts = { viewport: { width: 1280, height: 900 } }) {
  const ctx = await b.newContext(opts);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => results.push(`pageerror ${e.message.slice(0, 160)}`));
  p.aiBodies = [];
  p.on("request", (r) => { if (r.url().includes("/api/schedule-ai")) p.aiBodies.push(r.postData() || ""); });
  await p.goto(`${APP}/login`);
  await p.fill("input[type=email]", email);
  await p.fill("input[type=password]", PW);
  await p.getByRole("button", { name: "로그인", exact: true }).click();
  await p.waitForURL(/\/w(\/|$|\?)/, { timeout: 90000 });
  return p;
}
const rows = (calId, title) => rest(`calendar_events?calendar_id=eq.${calId}&title=eq.${encodeURIComponent(title)}&select=title,start_date,end_date,all_day,start_time,end_time,status,source,sync_state`);
async function waitRows(calId, title, n) {
  let r = [];
  for (let i = 0; i < 30; i++) { r = await rows(calId, title); if (r.length === n) return r; await new Promise((s) => setTimeout(s, 300)); }
  throw new Error(`expected ${n} rows for ${title}, got ${r.length}`);
}
const content = async (id) => JSON.stringify((await rest(`pages?id=eq.${id}&select=content`))[0].content);

async function ask(blk, text, tap = false) {
  const act = (l) => (tap ? l.tap() : l.click());
  if (!(await blk.locator("[data-ai-schedule-panel]").count())) await act(blk.locator("[data-ai-schedule]"));
  await blk.locator('textarea[aria-label="AI에게 일정 설명"]').fill(text);
  await act(blk.locator("[data-ai-schedule-ask]"));
  await blk.locator("[data-ai-proposal]").first().waitFor({ timeout: 20000 });
}
const proposal = (blk, title) => blk.locator(`[data-ai-proposal="${title}"]`);

(async () => {
  const ws = await rest("workspaces?select=id,name,created_by");
  const notes = ws.find((w) => w.name === "개인 노트(합성)");
  const shared = ws.find((w) => w.name === "Dot 공유(합성)");
  const users = await rest("profiles?select=id,email");
  const minsuId = users.find((u) => u.email === "minsu@example.test").id;
  const mJwt = await token("minsu@example.test");
  const calId = await (await fetch(`${SB}/rest/v1/rpc/ensure_main_calendar`, { method: "POST", headers: { apikey: ANON, Authorization: `Bearer ${mJwt}`, "Content-Type": "application/json" }, body: "{}" })).json();
  assert.match(calId, /^[0-9a-f-]{36}$/);
  const usageBefore = Number(psql(`select count(*) from public.ai_usage where user_id='${minsuId}' and feature='schedule-ai'`));

  const mainBlock = (id) => ({ id, type: "mainCalendar", props: { data: JSON.stringify({ ref: calId, owner: minsuId }) }, children: [] });
  const subBlock = (id) => ({ id, type: "calendar", props: { data: JSON.stringify({ tz: "Asia/Seoul", month: "2026-12", events: [] }) }, children: [] });
  const mk = async (w, title, c) => (await rest("pages", { method: "POST", body: { workspace_id: w.id, kind: "doc", title, content: c, created_by: w.created_by, updated_by: w.created_by, position: 82 } }))[0];
  const mainPage = await mk(notes, "AI 일정(합성)", [mainBlock("bmain1")]);
  const subPage = await mk(shared, "AI 일정 공유(합성)", [subBlock("bsub1")]);
  const phonePage = await mk(notes, "AI 일정 모바일(합성)", [mainBlock("bmain2")]);

  const b = await chromium.launch();
  const m = await login(b, "minsu@example.test");
  const mb = () => m.locator('[data-content-type="mainCalendar"]').first();

  await check("API: 로그인 없이 401, 아무것도 저장하지 않음", async () => {
    const r = await fetch(`${APP}/api/schedule-ai`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "2026-12-15 합성 침입" }) });
    assert.equal(r.status, 401);
    assert.equal(psql("select count(*) from public.calendar_events where title like '%합성 침입%'"), "0");
  });
  await check("제안 → 폼에 날짜·시간 채워짐 → 종료 시간 고치고 확인 화면(시간·캘린더) → 저장", async () => {
    await m.goto(`${APP}/w/${notes.id}/p/${mainPage.id}`);
    await mb().locator("[data-ai-schedule]").waitFor({ timeout: 30000 });
    await ask(mb(), "2026-12-15 15:00-16:30 합성 기획 회의; 2026-12-16 합성 점심 후보");
    assert.equal(await mb().locator("[data-ai-proposal]").count(), 2);
    assert.equal(psql(`select count(*) from public.calendar_events where calendar_id='${calId}' and title like '합성 기획%'`), "0", "nothing saved before confirm");
    await proposal(mb(), "합성 기획 회의").getByRole("button").click();
    const form = mb().locator(".nb-cal-form");
    await form.locator("[data-ai-draft]").waitFor();
    assert.equal(await form.locator('input[aria-label="일정 제목"]').inputValue(), "합성 기획 회의");
    assert.equal(await form.locator("input[type=date]").first().inputValue(), "2026-12-15");
    assert.equal(await form.locator("input[type=time]").nth(0).inputValue(), "15:00");
    assert.equal(await form.locator("input[type=time]").nth(1).inputValue(), "16:30");
    await form.locator("input[type=time]").nth(1).fill("17:00");
    await form.locator('button:has-text("다음: 확인")').click();
    const conf = mb().locator('section[aria-label="저장 전 확인"]');
    assert.match(await conf.locator('[data-confirm="time"]').innerText(), /오후 3:00 – 오후 5:00 \(Asia\/Seoul\)/);
    assert.match(await conf.locator('[data-confirm="target"]').innerText(), /메인 캘린더/);
    await conf.locator('button:has-text("저장")').click();
    const r = await waitRows(calId, "합성 기획 회의", 1);
    assert.deepEqual(r[0], { title: "합성 기획 회의", start_date: "2026-12-15", end_date: "2026-12-15", all_day: false, start_time: "15:00:00", end_time: "17:00:00", status: "confirmed", source: "newtion", sync_state: "local" });
    await proposal(mb(), "합성 기획 회의").and(mb().locator("[data-ai-saved]")).waitFor();
    assert.ok(await proposal(mb(), "합성 기획 회의").getByRole("button").isDisabled());
  });
  await check("AI에는 문장·시간대·워크스페이스 id만 보냄 (일정·페이지 내용 없음)", async () => {
    const sent = JSON.parse(m.aiBodies[0]);
    assert.deepEqual(Object.keys(sent).sort(), ["text", "tz", "workspaceId"]);
    assert.equal(sent.tz, "Asia/Seoul");
  });
  await check("중복 방지: 같은 제안을 다시 받아 저장 → 거절, 행 1개 유지", async () => {
    await ask(mb(), "2026-12-15 15:00-17:00 합성 기획 회의");
    await proposal(mb(), "합성 기획 회의").getByRole("button").click();
    await mb().locator('.nb-cal-form button:has-text("다음: 확인")').click();
    await mb().locator('section[aria-label="저장 전 확인"] button:has-text("저장")').click();
    await mb().locator('.nb-cal-err:has-text("중복으로 저장하지 않았어요")').waitFor({ timeout: 8000 });
    await m.waitForTimeout(800);
    assert.equal((await rows(calId, "합성 기획 회의")).length, 1);
    await mb().locator('.nb-cal-form button:has-text("취소")').click();
  });
  await check("중복 방지: 저장 버튼 연타(더블클릭)해도 1개", async () => {
    await ask(mb(), "2026-12-16 합성 점심 후보");
    await proposal(mb(), "합성 점심").getByRole("button").click();
    await mb().locator('.nb-cal-form button:has-text("다음: 확인")').click();
    await mb().locator('section[aria-label="저장 전 확인"] button:has-text("저장")').dblclick();
    const r = await waitRows(calId, "합성 점심", 1);
    assert.equal(r[0].status, "tentative");
    await m.waitForTimeout(1500);
    assert.equal((await rows(calId, "합성 점심")).length, 1);
  });

  await check("공유 페이지 캘린더에서 '내 메인 캘린더'로 저장 → 페이지 본문엔 아무것도 안 들어감", async () => {
    await m.goto(`${APP}/w/${shared.id}/p/${subPage.id}`);
    const sub = m.locator('[data-content-type="calendar"]').first();
    await sub.locator("[data-ai-schedule]").waitFor({ timeout: 30000 });
    await ask(sub, "2026-12-18 10:00-11:00 합성 비공개 진료");
    await proposal(sub, "합성 비공개 진료").getByRole("button").click();
    const form = sub.locator(".nb-cal-form");
    await form.locator('select[aria-label="저장할 캘린더"]').selectOption({ label: "내 메인 캘린더" });
    await form.locator('button:has-text("다음: 확인")').click();
    assert.match(await sub.locator('[data-confirm="target"]').innerText(), /내 메인 캘린더.*나만 보기/s);
    await sub.locator('section[aria-label="저장 전 확인"] button:has-text("저장")').click();
    await waitRows(calId, "합성 비공개 진료", 1);
    await m.waitForTimeout(2500);
    assert.ok(!(await content(subPage.id)).includes("비공개 진료"), "private title leaked into the shared page");
  });
  await check("같은 제안을 '이 페이지 캘린더'에 저장하면 페이지에 저장(페이지 독자에게 보임), 두 번째는 중복 거절", async () => {
    const sub = m.locator('[data-content-type="calendar"]').first();
    await ask(sub, "2026-12-19 합성 공유 회고");
    for (let i = 0; i < 2; i++) {
      if (i) { await ask(sub, "2026-12-19 합성 공유 회고"); }
      await proposal(sub, "합성 공유 회고").getByRole("button").click();
      await sub.locator(".nb-cal-form select").selectOption({ label: "이 페이지 캘린더" });
      await sub.locator('.nb-cal-form button:has-text("다음: 확인")').click();
      assert.match(await sub.locator('[data-confirm="target"]').innerText(), /이 페이지를 볼 수 있는 사람/);
      await sub.locator('section[aria-label="저장 전 확인"] button:has-text("저장")').click();
      if (i) await sub.locator('.nb-cal-err:has-text("중복으로 저장하지 않았어요")').waitFor({ timeout: 8000 });
    }
    let c = "";
    for (let i = 0; i < 30; i++) { c = await content(subPage.id); if (c.includes("합성 공유 회고")) break; await m.waitForTimeout(400); }
    assert.equal(c.split("합성 공유 회고").length - 1, 1, "saved exactly once in the page");
  });

  const d = await login(b, "dot@example.test");
  await check("다른 멤버(dot): 페이지 캘린더 일정은 보이고, 민수의 메인 캘린더 일정은 화면·API 모두 안 보임", async () => {
    await d.goto(`${APP}/w/${shared.id}/p/${subPage.id}`);
    const sub = d.locator('[data-content-type="calendar"]').first();
    await sub.locator('[data-date="2026-12-19"] .nb-cal-chip', { hasText: "합성 공유 회고" }).waitFor({ timeout: 30000 });
    assert.ok(!(await d.locator("body").innerText()).includes("비공개 진료"));
    const dJwt = await token("dot@example.test");
    assert.equal((await rest(`calendar_events?title=like.*${encodeURIComponent("합성")}*&select=id`, { jwt: dJwt })).length, 0);
    assert.equal((await rest(`calendars?id=eq.${calId}&select=id`, { jwt: dJwt })).length, 0);
  });
  const v = await login(b, "viewer@example.test");
  await check("뷰어: 남의 메인 캘린더는 잠금, 페이지 캘린더에도 AI·+일정 버튼 없음, API로 쓰기 불가", async () => {
    await v.goto(`${APP}/w/${notes.id}/p/${mainPage.id}`);
    await v.locator(".nb-cal-lock").first().waitFor({ timeout: 30000 });
    assert.equal(await v.locator("[data-ai-schedule]").count(), 0);
    const roPage = await mk(notes, "AI 일정 읽기 전용(합성)", [subBlock("bsub2")]);
    // An editor opens it first (pages made through the API get their live document from the first editor).
    await m.goto(`${APP}/w/${notes.id}/p/${roPage.id}`);
    await m.locator('[data-content-type="calendar"] [data-ai-schedule]').waitFor({ timeout: 30000 });
    await m.waitForTimeout(3000);
    await v.goto(`${APP}/w/${notes.id}/p/${roPage.id}`);
    await v.locator('[data-content-type="calendar"] .nb-cal-grid').waitFor({ timeout: 30000 });
    assert.equal(await v.locator("[data-ai-schedule]").count(), 0);
    assert.equal(await v.locator('button:has-text("+ 일정")').count(), 0);
    const vJwt = await token("viewer@example.test");
    const ins = await fetch(`${SB}/rest/v1/calendar_events`, { method: "POST", headers: { apikey: ANON, Authorization: `Bearer ${vJwt}`, "Content-Type": "application/json" }, body: JSON.stringify({ calendar_id: calId, title: "합성 위조", start_date: "2026-12-20", end_date: "2026-12-20" }) });
    assert.ok(ins.status >= 400, `insert ${ins.status}`);
    const forged = JSON.stringify([{ id: "bsub2", type: "calendar", props: { data: JSON.stringify({ tz: "Asia/Seoul", events: [{ id: "x", title: "합성 위조", date: "2026-12-20", allDay: true, status: "confirmed" }] }) }, children: [] }]);
    const up = await rest(`pages?id=eq.${roPage.id}`, { method: "PATCH", jwt: vJwt, body: { content: JSON.parse(forged) } });
    assert.equal(up.length, 0);
    await rest(`pages?id=eq.${roPage.id}`, { method: "DELETE" });
  });
  await check("사용량: AI 일정 호출이 'schedule-ai'로 기록 (호출 수만큼)", async () => {
    const after = Number(psql(`select count(*) from public.ai_usage where user_id='${minsuId}' and feature='schedule-ai'`));
    assert.equal(after - usageBefore, m.aiBodies.length);
  });

  const ph = await login(b, "minsu@example.test", { ...devices["iPhone 13"] });
  await check("iPhone: 탭만으로 제안 → 시간 수정 → 확인 → 저장, 단계마다 가로 스크롤 없음", async () => {
    const noSideways = async (step) => {
      const r = await ph.evaluate(() => ({ sw: document.scrollingElement.scrollWidth, w: window.innerWidth }));
      assert.ok(r.sw <= r.w, `${step}: ${r.sw} > ${r.w}`);
    };
    await ph.goto(`${APP}/w/${notes.id}/p/${phonePage.id}`);
    const blk = ph.locator('[data-content-type="mainCalendar"]').first();
    await blk.locator("[data-ai-schedule]").waitFor({ timeout: 30000 });
    await noSideways("block");
    await ask(blk, "2026-12-22 09:00-10:00 합성 모바일 회의", true);
    await noSideways("proposals");
    await proposal(blk, "합성 모바일 회의").getByRole("button").tap();
    const form = blk.locator(".nb-cal-form");
    await form.locator("input[type=time]").nth(0).fill("09:30");
    await noSideways("form");
    const t = await form.locator("input[type=time]").nth(1).boundingBox();
    assert.ok(t.x >= 0 && t.x + t.width <= 390, `time input off screen ${JSON.stringify(t)}`);
    await form.locator('button:has-text("다음: 확인")').tap();
    await noSideways("confirm");
    await blk.locator('section[aria-label="저장 전 확인"] button:has-text("저장")').tap();
    const r = await waitRows(calId, "합성 모바일 회의", 1);
    assert.equal(r[0].start_time, "09:30:00");
    await blk.locator('[data-ai-proposal="합성 모바일 회의"][data-ai-saved]').waitFor();
  });

  await b.close();
  for (const p of [mainPage, subPage, phonePage]) await rest(`pages?id=eq.${p.id}`, { method: "DELETE" });
  await rest(`calendar_events?calendar_id=eq.${calId}&title=like.${encodeURIComponent("합성*")}`, { method: "DELETE" });
  console.log(results.join("\n"));
  const ok = results.filter((x) => x.startsWith("ok")).length;
  console.log(`\n${ok}/${results.filter((x) => /^(ok|FAIL)/.test(x)).length} passed`);
  process.exit(results.some((x) => /^(FAIL|pageerror)/.test(x)) ? 1 : 0);
})().catch((e) => { console.error("CRASH", e); process.exit(2); });
