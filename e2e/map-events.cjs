/* eslint-disable @typescript-eslint/no-require-imports -- plain Node script, run with `node` */
/**
 * Map-linked events on a PHONE viewport (LOCAL stack, synthetic users, dummy places).
 *   APP=http://localhost:3125 SB_URL=http://127.0.0.1:54321 SB_SERVICE=<local> node e2e/map-events.cjs
 * Run e2e/reset-local.sh first.
 *
 * No request ever reaches Google or Apple: every navigation to a map host is answered by a local
 * stub (context.route) and only recorded, so the test can check exactly what would have been sent.
 */
const { chromium, devices } = require("playwright");
const assert = require("node:assert/strict");
const APP = process.env.APP || "http://localhost:3125";
const SB = process.env.SB_URL || "http://127.0.0.1:54321";
const SERVICE = process.env.SB_SERVICE;
const SHOTS = process.env.SHOTS; // optional directory for screenshots
if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(SB)) throw new Error("local stack only");

const results = [];
async function check(name, fn) {
  try { await fn(); results.push(`ok   ${name}`); } catch (e) { results.push(`FAIL ${name}: ${String(e.message).replace(/\s+/g, " ").slice(0, 400)}`); }
}
const H = { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json", Prefer: "return=representation" };
const rest = async (path, init = {}) => (await fetch(`${SB}/rest/v1/${path}`, { headers: H, ...init })).json();
const LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//;
const MAP_HOST = /^https:\/\/(www\.google\.com|google\.com|maps\.google\.com|maps\.app\.goo\.gl|maps\.apple\.com|maps\.apple)\//;

const IPHONE = { ...devices["iPhone 13"] };
delete IPHONE.defaultBrowserType; // chromium here, with the iPhone viewport/touch/UA

async function login(b, email, opts = IPHONE) {
  const ctx = await b.newContext(opts);
  const outside = []; // every request that left localhost
  await ctx.route((url) => !LOCAL.test(url.href), async (route) => {
    outside.push(route.request().url());
    if (MAP_HOST.test(route.request().url())) return route.fulfill({ status: 200, contentType: "text/html", body: "<title>stub</title>stub" });
    return route.abort();
  });
  const p = await ctx.newPage();
  p.outside = outside;
  p.reactErrors = [];
  p.on("console", (m) => { if (m.type() === "error" && /same key|Warning:/.test(m.text())) p.reactErrors.push(m.text().slice(0, 120)); });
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
async function saved(p) {
  await p.waitForTimeout(2500);
  await p.locator("text=저장됨").first().waitFor({ timeout: 15000 });
}
async function fillForm(scope, { title, date, start, end, name, address, url, note, target }) {
  await scope.locator('button:has-text("+ 일정")').first().click();
  const f = scope.locator(".nb-cal-form");
  await f.locator('input[aria-label="일정 제목"]').fill(title);
  await f.locator("input[type=date]").nth(0).fill(date);
  if (start) {
    await f.locator('label:has-text("종일") input').uncheck();
    await f.locator("input[type=time]").nth(0).fill(start);
    if (end) await f.locator("input[type=time]").nth(1).fill(end);
  }
  if (note) await f.locator('textarea[placeholder^="메모"]').fill(note);
  if (name) await f.locator('input[aria-label="장소명"]').fill(name);
  if (address) await f.locator('input[aria-label="주소"]').fill(address);
  if (url) await f.locator('input[aria-label="지도 링크"]').fill(url);
  if (target) await f.locator('select[aria-label="저장할 캘린더"]').selectOption({ label: target });
  return f;
}
const confirmBox = (scope) => scope.locator('section[aria-label="저장 전 확인"]');
async function pickDay(scope, date) { await scope.locator(`[data-date="${date}"]`).click({ position: { x: 4, y: 4 } }); }
/** Click a link that opens a new tab; returns the URL the tab was sent to (answered by the stub). */
async function popupUrl(p, link) {
  const [tab] = await Promise.all([p.context().waitForEvent("page"), link.click()]);
  await tab.waitForLoadState("domcontentloaded").catch(() => {});
  const u = tab.url();
  await tab.close();
  return u;
}

const GLINK = "https://maps.app.goo.gl/SyntheticAbC123";
const OFFICE = { name: "합성 사무실", address: "서울 합성구 예시로 10" };
const LUNCH = { name: "합성 식당", address: "서울 합성구 예시로 1" };
const enc = encodeURIComponent;

(async () => {
  const pages = await rest("pages?select=id,title,workspace_id,content");
  const P = Object.fromEntries(pages.map((x) => [x.title, x]));
  const memo = P["회의 메모(합성)"], subPage = P["캘린더 먼저(합성)"];
  // the calendar block's own data (opening a page may add default props to other blocks)
  const calData = (content) => content.find((x) => x.type === "calendar").props.data;
  const subBefore = calData(subPage.content);
  const b = await chromium.launch();
  const m = await login(b, "minsu@example.test");
  const blk = () => m.locator('[data-content-type="mainCalendar"]').first();

  await check("모바일: 메인 캘린더 블록 삽입", async () => {
    await open(m, memo);
    await m.locator(".bn-block-content").last().click();
    await m.keyboard.press("End");
    await m.keyboard.press("Enter");
    await m.keyboard.type("/메인 캘린더");
    await m.waitForTimeout(600);
    await m.locator(".bn-suggestion-menu-item", { hasText: "메인 캘린더" }).first().click();
    await blk().locator(".nb-cal-private").waitFor({ timeout: 10000 });
    await saved(m);
  });

  await check("잘못된 링크는 입력 중 거부되고 확인 단계로 넘어가지 않음", async () => {
    const f = await fillForm(blk(), { title: "합성 거부 테스트", date: "2026-12-10", name: "합성" });
    const url = f.locator('input[aria-label="지도 링크"]');
    for (const bad of [
      "http://maps.google.com/?q=x",
      "https://evil.example/maps",
      "https://www.google.com.evil.example/maps",
      "https://www.google.com/url?q=https://evil.example",
      "https://www.google.com@evil.example/maps",
      "javascript:alert(1)",
    ]) {
      await url.fill(bad);
      await f.locator("[data-url-error]").waitFor({ timeout: 3000 });
      assert.equal(await url.getAttribute("aria-invalid"), "true", bad);
      await f.locator('button:has-text("다음: 확인")').click();
      assert.equal(await confirmBox(blk()).count(), 0, `confirm shown for ${bad}`);
    }
    await url.fill("");
    assert.equal(await f.locator("[data-url-error]").count(), 0);
    await f.locator('button:has-text("취소")').click();
    assert.equal((await rest(`calendar_events?title=eq.${enc("합성 거부 테스트")}&select=id`)).length, 0);
  });

  await check("앱을 거치지 않은 직접 저장(REST)도 DB가 거부", async () => {
    const t = await (await fetch(`${SB}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: SERVICE, "Content-Type": "application/json" }, body: JSON.stringify({ email: "minsu@example.test", password: "Synthetic!2026" }) })).json();
    const [cal] = await rest("calendars?select=id,owner_id&kind=eq.main");
    const r = await fetch(`${SB}/rest/v1/calendar_events`, {
      method: "POST", headers: { apikey: SERVICE, Authorization: `Bearer ${t.access_token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ calendar_id: cal.id, title: "합성 우회", start_date: "2026-12-10", end_date: "2026-12-10", location_url: "https://evil.example/maps" }),
    });
    assert.equal(r.status, 400);
    assert.match(await r.text(), /calendar_events_location_check/);
  });

  await check("장소(이름·주소) 첨부 → 저장 전 확인에 날짜·시간·캘린더·장소 → 저장", async () => {
    await fillForm(blk(), { title: "합성 오전 회의", date: "2026-12-10", start: "10:00", end: "11:00", ...OFFICE });
    await blk().locator('.nb-cal-form button:has-text("다음: 확인")').click();
    const c = confirmBox(blk());
    await c.waitFor();
    assert.equal(await c.locator('[data-confirm="date"]').innerText(), "12월 10일 (목)");
    assert.equal(await c.locator('[data-confirm="time"]').innerText(), "오전 10:00 – 오전 11:00 (Asia/Seoul)");
    assert.match(await c.locator('[data-confirm="target"]').innerText(), /^메인 캘린더/);
    assert.match(await c.locator('[data-confirm="place"]').innerText(), /합성 사무실 · 서울 합성구 예시로 10/);
    assert.equal(m.outside.length, 0, `nothing left the app yet: ${m.outside.join(", ")}`);
    await c.locator('button:has-text("저장")').click();
    await c.waitFor({ state: "detached", timeout: 8000 });
  });

  await check("'고치기'로 돌아가 수정 가능, 지도 링크 첨부 일정 저장", async () => {
    await fillForm(blk(), { title: "합성 점심", date: "2026-12-10", start: "12:00", end: "13:00", note: "합성 메모: 외부로 보내면 안 됨", ...LUNCH, url: GLINK });
    await blk().locator('.nb-cal-form button:has-text("다음: 확인")').click();
    const c = confirmBox(blk());
    assert.match(await c.locator('[data-confirm="place"]').innerText(), /링크: maps\.app\.goo\.gl/);
    await c.locator('button:has-text("고치기")').click();
    await blk().locator('.nb-cal-form input[aria-label="장소명"]').waitFor();
    assert.equal(await blk().locator('.nb-cal-form input[aria-label="지도 링크"]').inputValue(), GLINK);
    await blk().locator('.nb-cal-form button:has-text("다음: 확인")').click();
    await c.locator('button:has-text("저장")').click();
    await c.waitFor({ state: "detached", timeout: 8000 });
    const [row] = await rest(`calendar_events?title=eq.${enc("합성 점심")}&select=location_name,location_address,location_url`);
    assert.deepEqual(row, { location_name: LUNCH.name, location_address: LUNCH.address, location_url: GLINK });
  });

  await check("일정에서 지도 열기: 붙인 링크 그대로 / 다른 제공자는 주소 검색 (제목·메모 미포함)", async () => {
    await pickDay(blk(), "2026-12-10");
    const item = blk().locator('.nb-cal-item[data-event="합성 점심"]');
    await item.waitFor();
    assert.match(await item.locator(".nb-cal-place").innerText(), /합성 식당 · 서울 합성구 예시로 1/);
    const links = item.locator(".nb-cal-maps > a");
    // iPhone: Apple Maps first
    assert.deepEqual(await links.allInnerTexts(), ["Apple 지도에서 열기", "Google 지도에서 열기"]);
    for (const a of await links.all()) {
      assert.equal(await a.getAttribute("target"), "_blank");
      assert.match(await a.getAttribute("rel"), /noopener/);
      assert.match(await a.getAttribute("rel"), /noreferrer/);
    }
    const g = await popupUrl(m, item.getByRole("link", { name: "Google 지도에서 열기" }));
    assert.equal(g, GLINK);
    const a = await popupUrl(m, item.getByRole("link", { name: "Apple 지도에서 열기" }));
    assert.equal(a, `https://maps.apple.com/?q=${enc(LUNCH.address)}`);
    for (const u of [g, a]) assert.ok(!decodeURIComponent(u).includes("합성 점심") && !decodeURIComponent(u).includes("합성 메모"), u);
  });

  await check("이전 일정 장소부터 길찾기 (첫 일정에는 없음)", async () => {
    const item = blk().locator('.nb-cal-item[data-event="합성 점심"]');
    const dir = item.locator(".nb-cal-dir");
    assert.match(await dir.innerText(), /이전 일정 ‘합성 사무실’에서 길찾기/);
    const g = await popupUrl(m, item.getByRole("link", { name: "이전 일정 장소에서 길찾기 (Google 지도)" }));
    assert.equal(g, `https://www.google.com/maps/dir/?api=1&origin=${enc(OFFICE.address)}&destination=${enc(LUNCH.address)}`);
    const a = await item.getByRole("link", { name: "이전 일정 장소에서 길찾기 (Apple 지도)" }).getAttribute("href");
    assert.equal(a, `https://maps.apple.com/?saddr=${enc(OFFICE.address)}&daddr=${enc(LUNCH.address)}`);
    assert.equal(await blk().locator('.nb-cal-item[data-event="합성 오전 회의"] .nb-cal-dir').count(), 0);
  });

  await check("지도 서비스로 나간 요청은 클릭한 지도 링크뿐 (자동 전송·미리보기 없음)", async () => {
    assert.ok(m.outside.length >= 3, m.outside.join(", "));
    for (const u of m.outside) assert.match(u, MAP_HOST, u);
    for (const u of m.outside) assert.ok(!decodeURIComponent(u).includes("합성 메모"), u);
  });

  await check("모바일 화면: 가로 넘침 없음", async () => {
    const over = await m.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(over <= 1, `overflow ${over}px`);
    if (SHOTS) await blk().screenshot({ path: `${SHOTS}/map-mobile-list.png` });
  });

  await check("기존 일정 수정: 캘린더는 기존 위치 유지로 표시, 장소 지우기", async () => {
    await blk().locator('.nb-cal-item[data-event="합성 오전 회의"] .nb-cal-row').click();
    const f = blk().locator(".nb-cal-form");
    assert.equal(await f.locator('select[aria-label="저장할 캘린더"]').count(), 0);
    await f.locator('input[aria-label="주소"]').fill("");
    await f.locator('button:has-text("다음: 확인")').click();
    const c = confirmBox(blk());
    assert.match(await c.locator('[data-confirm="target"]').innerText(), /기존 위치 유지/);
    if (SHOTS) await c.screenshot({ path: `${SHOTS}/map-mobile-confirm.png` });
    await c.locator('button:has-text("저장")').click();
    await c.waitFor({ state: "detached", timeout: 8000 });
    const [row] = await rest(`calendar_events?title=eq.${enc("합성 오전 회의")}&select=location_name,location_address`);
    assert.deepEqual(row, { location_name: OFFICE.name, location_address: null });
  });

  await check("페이지 캘린더(서브)에서 새 일정: 기본 대상은 메인, 페이지 본문에는 안 들어감", async () => {
    await open(m, subPage);
    const sub = m.locator('[data-content-type="calendar"]').first();
    await fillForm(sub, { title: "합성 저녁", date: "2026-12-11", start: "19:00", end: "20:00", name: "합성 레스토랑" });
    assert.equal(await sub.locator('select[aria-label="저장할 캘린더"]').inputValue(), "main");
    await sub.locator('.nb-cal-form button:has-text("다음: 확인")').click();
    assert.match(await confirmBox(sub).locator('[data-confirm="target"]').innerText(), /내 메인 캘린더.*나만 보기/s);
    await confirmBox(sub).locator('button:has-text("저장")').click();
    await sub.locator('.nb-cal-notice:has-text("내 메인 캘린더에 저장했어요")').waitFor({ timeout: 8000 });
    assert.equal((await rest(`calendar_events?title=eq.${enc("합성 저녁")}&select=location_name`))[0]?.location_name, "합성 레스토랑");
    await m.waitForTimeout(2500);
    const [now] = await rest(`pages?id=eq.${subPage.id}&select=content`);
    assert.equal(calData(now.content), subBefore, "page calendar data unchanged (the event went to main only)");
  });

  await check("페이지 캘린더(서브)에 장소 저장 → 열기 링크 (페이지 권한 그대로)", async () => {
    const sub = m.locator('[data-content-type="calendar"]').first();
    await fillForm(sub, { title: "합성 팀 산책", date: "2026-12-12", name: "합성 공원", url: "https://maps.apple.com/?q=%ED%95%A9%EC%84%B1", target: "이 페이지 캘린더" });
    await sub.locator('.nb-cal-form button:has-text("다음: 확인")').click();
    assert.match(await confirmBox(sub).locator('[data-confirm="target"]').innerText(), /이 페이지 캘린더/);
    await confirmBox(sub).locator('button:has-text("저장")').click();
    await pickDay(sub, "2026-12-12");
    const item = sub.locator('.nb-cal-item[data-event="합성 팀 산책"]');
    assert.equal(await item.getByRole("link", { name: "Apple 지도에서 열기" }).getAttribute("href"), "https://maps.apple.com/?q=%ED%95%A9%EC%84%B1");
    assert.equal(await item.getByRole("link", { name: "Google 지도에서 열기" }).getAttribute("href"), `https://www.google.com/maps/search/?api=1&query=${enc("합성 공원")}`);
    await saved(m);
  });

  await check("뷰어: 남의 메인 캘린더 장소는 화면·응답 어디에도 없음 (잠금만)", async () => {
    const v = await login(b, "viewer@example.test");
    const bodies = [];
    v.on("response", async (r) => { if (r.url().includes("/rest/v1/")) { try { bodies.push(await r.text()); } catch {} } });
    await open(v, memo);
    await v.locator('[data-content-type="mainCalendar"] .nb-cal-lock').first().waitFor({ timeout: 10000 });
    const text = await v.locator(".bn-editor").innerText();
    for (const s of ["합성 식당", "합성 사무실", "maps.app.goo.gl"]) {
      assert.ok(!text.includes(s), `screen shows ${s}`);
      assert.ok(!bodies.some((x) => x.includes(s)), `response has ${s}`);
    }
    assert.equal(v.outside.length, 0);
  });

  await check("React 경고 없음", async () => assert.deepEqual(m.reactErrors, []));
  await b.close();
  console.log(results.join("\n"));
  console.log(`\n${results.filter((x) => x.startsWith("ok")).length}/${results.length} passed`);
  process.exit(results.some((x) => x.startsWith("FAIL")) ? 1 : 0);
})().catch((e) => { console.error("CRASH", e); process.exit(2); });
