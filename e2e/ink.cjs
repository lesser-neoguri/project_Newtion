/* eslint-disable @typescript-eslint/no-require-imports -- plain Node script, run with `node` */
/**
 * Handwriting block: save, duplicate prevention, viewer read-only, iPhone gestures
 * (finger scrolls, pencil writes, palm ignored, optional finger writing), no sideways scroll.
 * LOCAL Supabase + synthetic users only. Run e2e/reset-local.sh first.
 */
const { chromium, devices } = require("playwright");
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
async function login(b, email, opts = { viewport: { width: 1280, height: 900 } }) {
  const ctx = await b.newContext(opts);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => results.push(`pageerror ${e.message.slice(0, 160)}`));
  await p.goto(`${APP}/login`);
  await p.fill("input[type=email]", email);
  await p.fill("input[type=password]", PW);
  await p.getByRole("button", { name: "로그인", exact: true }).click();
  await p.waitForURL(/\/w(\/|$|\?)/, { timeout: 90000 });
  return p;
}
/** Strokes saved in the DB for the ink block(s) of a page. */
async function saved(pageId, blockId) {
  const c = (await rest(`pages?id=eq.${pageId}&select=content`))[0].content;
  const out = [];
  const walk = (bs) => bs.forEach((b) => { if (b.type === "ink" && (!blockId || b.id === blockId)) out.push(JSON.parse(b.props.data || "{}").strokes || []); if (b.children) walk(b.children); });
  walk(c);
  return out;
}
async function waitSaved(page, pageId, blockId, n) {
  let got;
  for (let i = 0; i < 40; i++) {
    got = (await saved(pageId, blockId))[0] || [];
    if (got.length === n) return got;
    await page.waitForTimeout(400);
  }
  throw new Error(`expected ${n} saved strokes, got ${got.length}`);
}
const strokesOnScreen = (p, sel = "[data-ink]") => p.locator(sel).first().locator("path[data-stroke]").count();
async function box(p, sel = "[data-ink]") { const el = p.locator(sel).first(); await el.scrollIntoViewIfNeeded(); return el.boundingBox(); }
async function mouseStroke(p, x0, y0, x1, y1) {
  const bb = await box(p);
  await p.mouse.move(bb.x + bb.width * x0, bb.y + bb.height * y0);
  await p.mouse.down();
  for (let i = 1; i <= 8; i++) await p.mouse.move(bb.x + bb.width * (x0 + ((x1 - x0) * i) / 8), bb.y + bb.height * (y0 + ((y1 - y0) * i) / 8));
  await p.mouse.up();
}
/** Synthetic pen / touch pointer stroke (what Safari sends for Apple Pencil is pointerType "pen"). */
async function pointerStroke(p, type, id, x0, y0, x1, y1, { extraDown } = {}) {
  const bb = await box(p);
  await p.evaluate(({ bb, type, id, x0, y0, x1, y1, extraDown }) => {
    const el = document.querySelector("[data-ink]");
    const at = (x, y) => ({ clientX: bb.x + bb.width * x, clientY: bb.y + bb.height * y });
    const fire = (kind, pid, ptype, pos) => el.dispatchEvent(new PointerEvent(kind, { pointerId: pid, pointerType: ptype, isPrimary: pid === id, bubbles: true, cancelable: true, button: 0, buttons: kind === "pointerup" ? 0 : 1, ...pos }));
    fire("pointerdown", id, type, at(x0, y0));
    if (extraDown) { fire("pointerdown", 99, "touch", at(0.9, 0.9)); fire("pointermove", 99, "touch", at(0.8, 0.8)); fire("pointerup", 99, "touch", at(0.8, 0.8)); }
    for (let i = 1; i <= 8; i++) fire("pointermove", id, type, at(x0 + ((x1 - x0) * i) / 8, y0 + ((y1 - y0) * i) / 8));
    fire("pointerup", id, type, at(x1, y1));
    // what a browser may send after pointerup: must not save the stroke again
    fire("pointercancel", id, type, at(x1, y1));
    fire("lostpointercapture", id, type, at(x1, y1));
  }, { bb, type, id, x0, y0, x1, y1, extraDown });
}
/** Real touch input through the DevTools protocol (as a finger on a phone). */
async function fingerSwipe(p, x0, y0, x1, y1) {
  const cdp = await p.context().newCDPSession(p);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x0, y: y0 }] });
  for (let i = 1; i <= 10; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x0 + ((x1 - x0) * i) / 10, y: y0 + ((y1 - y0) * i) / 10 }] });
    await p.waitForTimeout(16);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}

(async () => {
  const ws = await rest("workspaces?select=id,name,created_by");
  const notes = ws.find((w) => w.name === "개인 노트(합성)");
  const para = (i) => ({ id: `pp${i}`, type: "paragraph", props: {}, content: [{ type: "text", text: `합성 문단 ${i} — 스크롤용 본문입니다.`, styles: {} }], children: [] });
  const ink = (id) => ({ id, type: "ink", props: { data: "" }, children: [] });
  const mk = async (title, content) => (await rest("pages", { method: "POST", body: { workspace_id: notes.id, kind: "doc", title, content, created_by: notes.created_by, updated_by: notes.created_by, position: 81 } }))[0];
  const page = await mk("필기(합성)", [para(0), ink("bink1")]);
  const phone = await mk("필기 모바일(합성)", [...Array.from({ length: 12 }, (_, i) => para(i)), ink("bink2"), ...Array.from({ length: 12 }, (_, i) => para(i + 20))]);
  const slash = await mk("필기 슬래시(합성)", [para(0)]);

  const b = await chromium.launch();
  const m = await login(b, "minsu@example.test");

  await check("마우스로 쓴 획이 화면과 DB에 한 번씩 저장, 새로 열어도 그대로", async () => {
    await m.goto(`${APP}/w/${notes.id}/p/${page.id}`);
    await m.locator("[data-ink-tools]").waitFor({ timeout: 30000 });
    await mouseStroke(m, 0.1, 0.2, 0.5, 0.4);
    await mouseStroke(m, 0.2, 0.6, 0.7, 0.6);
    assert.equal(await strokesOnScreen(m), 2);
    const s = await waitSaved(m, page.id, "bink1", 2);
    assert.equal(new Set(s.map((x) => x.id)).size, 2);
    assert.ok(s.every((x) => x.p.split(" ").length >= 4 && x.p.split(" ").every((v) => Number.isInteger(+v) && +v >= 0 && +v <= 1000)));
    await m.reload();
    await m.locator("[data-ink-tools]").waitFor({ timeout: 30000 });
    assert.equal(await strokesOnScreen(m), 2);
  });
  await check("중복 방지: pointerup 뒤 pointercancel·lostpointercapture가 와도 한 획만 저장", async () => {
    await pointerStroke(m, "pen", 7, 0.3, 0.8, 0.6, 0.9);
    await m.waitForTimeout(300);
    assert.equal(await strokesOnScreen(m), 3);
    const s = await waitSaved(m, page.id, "bink1", 3);
    await m.waitForTimeout(1500);
    assert.equal((await saved(page.id, "bink1"))[0].length, 3);
    assert.equal(new Set(s.map((x) => x.id)).size, 3);
  });
  await check("되돌리기는 내 마지막 획만, 지우개는 닿은 획만 지움", async () => {
    await m.locator("[data-ink-undo]").click();
    await waitSaved(m, page.id, "bink1", 2);
    await m.locator("[data-ink-eraser]").click();
    await mouseStroke(m, 0.45, 0.5, 0.45, 0.7); // crosses the horizontal line at y=0.6 only
    const s = await waitSaved(m, page.id, "bink1", 1);
    assert.equal(await strokesOnScreen(m), 1);
    assert.ok(s[0].p.startsWith("100 "), `left stroke kept: ${s[0].p.slice(0, 20)}`);
    await m.locator("[data-ink-eraser]").click();
  });
  await check("/필기 슬래시 메뉴로 블록 하나만 추가", async () => {
    await m.goto(`${APP}/w/${notes.id}/p/${slash.id}`);
    const body = m.locator(".bn-editor [data-content-type=paragraph]").last();
    await body.waitFor({ timeout: 30000 });
    await body.click();
    await m.keyboard.press("End");
    await m.keyboard.press("Enter");
    await m.keyboard.type("/필기");
    await m.locator(".bn-suggestion-menu-item", { hasText: "필기" }).first().waitFor();
    await m.keyboard.press("Enter");
    await m.locator("[data-ink-tools]").waitFor();
    await mouseStroke(m, 0.2, 0.3, 0.6, 0.5);
    for (let i = 0; i < 30; i++) {
      const all = await saved(slash.id);
      if (all.length === 1 && all[0].length === 1) return;
      await m.waitForTimeout(400);
    }
    throw new Error("slash block not saved once: " + JSON.stringify(await saved(slash.id)).slice(0, 200));
  });

  const v = await login(b, "viewer@example.test");
  await check("뷰어: 필기는 보이지만 도구 없음, 그려도 바뀌지 않음", async () => {
    await v.goto(`${APP}/w/${notes.id}/p/${page.id}`);
    await v.locator("[data-ink-readonly]").waitFor({ timeout: 30000 });
    assert.equal(await v.locator("[data-ink-tools]").count(), 0);
    assert.equal(await strokesOnScreen(v), 1);
    await mouseStroke(v, 0.1, 0.1, 0.9, 0.9);
    await pointerStroke(v, "pen", 3, 0.1, 0.9, 0.9, 0.1);
    assert.equal(await strokesOnScreen(v), 1);
    await v.waitForTimeout(1500);
    assert.equal((await saved(page.id, "bink1"))[0].length, 1);
  });
  await check("뷰어·외부인·익명은 API로도 필기를 바꿀 수 없음 (외부인·익명은 읽기도 불가)", async () => {
    const forged = [{ id: "bink1", type: "ink", props: { data: JSON.stringify({ h: 500, strokes: [] }) }, children: [] }];
    for (const email of ["viewer@example.test", "outsider@example.test"]) {
      const jwt = await token(email);
      const r = await rest(`pages?id=eq.${page.id}`, { method: "PATCH", jwt, body: { content: forged } });
      assert.equal(r.length, 0, `${email} updated`);
    }
    assert.equal((await rest(`pages?id=eq.${page.id}&select=id`, { jwt: await token("outsider@example.test") })).length, 0);
    const anon = await fetch(`${SB}/rest/v1/pages?id=eq.${page.id}&select=content`, { headers: { apikey: ANON } });
    assert.equal((await anon.json()).length ?? 0, 0);
    assert.equal((await saved(page.id, "bink1"))[0].length, 1);
  });

  const ph = await login(b, "minsu@example.test", { ...devices["iPhone 13"] });
  await check("iPhone: 가로 스크롤 없음, 캔버스가 화면 폭 안", async () => {
    await ph.goto(`${APP}/w/${notes.id}/p/${phone.id}`);
    await ph.locator("[data-ink-tools]").waitFor({ timeout: 30000 });
    const r = await ph.evaluate(() => {
      const se = document.scrollingElement;
      const c = document.querySelector("[data-ink]").getBoundingClientRect();
      const t = document.querySelector("[data-ink-tools]").getBoundingClientRect();
      return { sw: se.scrollWidth, w: window.innerWidth, left: c.left, right: c.right, tright: t.right };
    });
    assert.ok(r.sw <= r.w, `page ${r.sw} > ${r.w}`);
    assert.ok(r.left >= 0 && r.right <= r.w && r.tright <= r.w, JSON.stringify(r));
  });
  await check("iPhone: 손가락으로 캔버스를 쓸면 페이지가 스크롤되고 획은 안 생김", async () => {
    const bb = await box(ph);
    const css = await ph.locator("[data-ink]").evaluate((el) => getComputedStyle(el).touchAction);
    assert.notEqual(css, "none");
    const y0 = await ph.evaluate(() => (document.querySelector(".page-scroller") || document.scrollingElement).scrollTop);
    await fingerSwipe(ph, bb.x + bb.width / 2, bb.y + bb.height * 0.8, bb.x + bb.width / 2, bb.y + bb.height * 0.1);
    await ph.waitForTimeout(600);
    const y1 = await ph.evaluate(() => (document.querySelector(".page-scroller") || document.scrollingElement).scrollTop);
    assert.equal(await strokesOnScreen(ph), 0);
    assert.ok(y1 > y0, `scroll ${y0} → ${y1}`);
  });
  await check("iPhone: 펜슬(pen)은 바로 쓰고, 펜슬을 댄 동안 손바닥 터치는 무시", async () => {
    await pointerStroke(ph, "pen", 11, 0.1, 0.3, 0.8, 0.4, { extraDown: true });
    await ph.waitForTimeout(300);
    assert.equal(await strokesOnScreen(ph), 1);
    const s = await waitSaved(ph, phone.id, "bink2", 1);
    assert.equal(s.length, 1);
  });
  await check("iPhone: '손가락으로 쓰기'를 켜면 손가락으로 쓰고 스크롤은 막힘", async () => {
    await ph.locator("[data-ink-finger]").tap();
    assert.equal(await ph.locator("[data-ink-finger]").getAttribute("aria-pressed"), "true");
    assert.equal(await ph.locator("[data-ink]").evaluate((el) => getComputedStyle(el).touchAction), "none");
    const bb = await box(ph);
    const y0 = await ph.evaluate(() => (document.querySelector(".page-scroller") || document.scrollingElement).scrollTop);
    await fingerSwipe(ph, bb.x + bb.width * 0.2, bb.y + bb.height * 0.7, bb.x + bb.width * 0.7, bb.y + bb.height * 0.5);
    await ph.waitForTimeout(400);
    const y1 = await ph.evaluate(() => (document.querySelector(".page-scroller") || document.scrollingElement).scrollTop);
    assert.equal(await strokesOnScreen(ph), 2);
    assert.ok(Math.abs(y1 - y0) < 2, `scrolled ${y0} → ${y1}`);
    await waitSaved(ph, phone.id, "bink2", 2);
  });
  await check("다른 기기(데스크톱)에서 같은 페이지를 열면 두 획 모두 보이고 이어 쓰기도 합쳐짐", async () => {
    await m.goto(`${APP}/w/${notes.id}/p/${phone.id}`);
    await m.locator("[data-ink-tools]").waitFor({ timeout: 30000 });
    assert.equal(await strokesOnScreen(m), 2);
    await mouseStroke(m, 0.1, 0.9, 0.9, 0.9);
    const s = await waitSaved(m, phone.id, "bink2", 3);
    assert.equal(new Set(s.map((x) => x.id)).size, 3);
  });

  await b.close();
  for (const p of [page, phone, slash]) await rest(`pages?id=eq.${p.id}`, { method: "DELETE" });
  console.log(results.join("\n"));
  const ok = results.filter((x) => x.startsWith("ok")).length;
  console.log(`\n${ok}/${results.filter((x) => /^(ok|FAIL)/.test(x)).length} passed`);
  process.exit(results.some((x) => /^(FAIL|pageerror)/.test(x)) ? 1 : 0);
})().catch((e) => { console.error("CRASH", e); process.exit(2); });
