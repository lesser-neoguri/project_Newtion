/* eslint-disable @typescript-eslint/no-require-imports -- plain Node script, run with `node` */
/**
 * Per-user workspace order, through the real sidebar menu. LOCAL Supabase stack + synthetic users only.
 *
 *   Fixture: e2e/reset-local.sh + e2e/seed-phase1.sql from feature/workspace-revamp (synthetic users/workspaces).
 *   APP=http://localhost:3127 SB_URL=http://127.0.0.1:54321 SB_SERVICE=<local service key> node e2e/workspace-order.cjs
 *
 * Covers: Alt+↑/↓, drag (mouse on the row, touch on the grip) with the list reordering live while
 * dragging and saving only on release, Escape cancels, no ↑/↓ buttons, reload keeps the order (server,
 * not just this browser), another user's order is untouched, rows are private, pages are not modified.
 */
const { chromium, devices } = require("playwright");
const assert = require("node:assert/strict");

const APP = process.env.APP || "http://localhost:3127";
const SB = process.env.SB_URL || "http://127.0.0.1:54321";
const SERVICE = process.env.SB_SERVICE;
const PW = "Synthetic!2026";
const SHOTS = process.env.SHOTS || null;
if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(SB) || !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(APP)) {
  throw new Error("refusing: APP and SB_URL must be local");
}

let passed = 0;
const results = [];
async function check(name, fn) {
  try { await fn(); passed++; results.push(`ok   ${name}`); }
  catch (e) { results.push(`FAIL ${name}: ${String(e.message).split("\n")[0].slice(0, 220)}`); }
}
async function rest(path, { token = SERVICE, method = "GET", body } = {}) {
  const r = await fetch(`${SB}/rest/v1/${path}`, {
    method,
    headers: { apikey: SERVICE, Authorization: `Bearer ${token}`, "Content-Type": "application/json", Prefer: "return=representation" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}
async function userToken(email) {
  const r = await fetch(`${SB}/auth/v1/token?grant_type=password`, {
    method: "POST", headers: { apikey: SERVICE, "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PW }),
  });
  return (await r.json()).access_token;
}
async function login(ctx, email) {
  const p = await ctx.newPage();
  p.on("pageerror", (e) => results.push(`pageerror ${e.message.slice(0, 160)}`));
  await p.goto(`${APP}/login`);
  await p.fill("input[type=email]", email);
  await p.fill("input[type=password]", PW);
  await p.click('button:has-text("로그인")');
  await p.waitForURL(/\/w\/[0-9a-f-]{36}/, { timeout: 90000 });
  await p.waitForSelector('button[aria-label="워크스페이스 전환"]:visible', { timeout: 60000 });
  return p;
}
const opts = (p) => p.locator('[role="listbox"]:visible [role="option"]');
async function openMenu(p) {
  if (!(await p.locator('[role="listbox"]:visible').count())) await p.click('button[aria-label="워크스페이스 전환"]:visible');
  await p.waitForSelector('[role="listbox"]:visible [role="option"]');
}
// workspace names only (each option is "<icon> <name>")
const optNames = (p) => opts(p).evaluateAll((els) => els.map((el) => el.querySelectorAll("span")[1].textContent.trim()));
async function names(p) {
  await openMenu(p);
  return optNames(p);
}
async function closeMenu(p) { await p.keyboard.press("Escape"); await p.mouse.click(5, 700).catch(() => {}); }
async function reload(p) {
  await p.reload();
  await p.waitForSelector('button[aria-label="워크스페이스 전환"]:visible', { timeout: 60000 });
}
const row = (p, name) => p.locator('[role="listbox"]:visible [data-ws-row]', { hasText: name });
/**
 * Drag a workspace row with the mouse onto another row (lower half when moving down, upper half when
 * moving up). `during` runs while the button is still held.
 */
async function dragRow(p, from, to, during) {
  const a = await opts(p).filter({ hasText: from }).boundingBox();
  const b = await opts(p).filter({ hasText: to }).boundingBox();
  await p.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await p.mouse.down();
  await p.mouse.move(a.x + a.width / 2, b.y + b.height * (b.y > a.y ? 0.8 : 0.2), { steps: 10 });
  if (during) await during();
  await p.mouse.up();
}
/** The same with a finger on the row's grip (touch events through CDP: pointerType "touch"). */
async function touchDragRow(p, from, to, during) {
  const g = await row(p, from).locator(".nb-ws-grip").boundingBox();
  const b = await opts(p).filter({ hasText: to }).boundingBox();
  const cdp = await p.context().newCDPSession(p);
  const x = g.x + g.width / 2, y0 = g.y + g.height / 2, y1 = b.y + b.height * (b.y > g.y ? 0.8 : 0.2);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: y0 }] });
  for (let i = 1; i <= 10; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y0 + ((y1 - y0) * i) / 10 }] });
    await p.waitForTimeout(16);
  }
  if (during) await during();
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await cdp.detach();
}
async function serverOrder(token) {
  const rows = await rest("user_workspace_prefs?select=workspace_id,sort_order&order=sort_order", { token });
  return rows.map((r) => r.workspace_id);
}
const pageSnapshot = async () => JSON.stringify(await rest("pages?select=id,title,content,updated_at&order=id"));

(async () => {
  assert.ok(SERVICE, "SB_SERVICE (local service key) is required");
  const dotToken = await userToken("dot@example.test");
  const minsuToken = await userToken("minsu@example.test");
  // Dot needs two workspaces of their own order to compare (synthetic, local only).
  await rest("rpc/create_workspace", { token: dotToken, method: "POST", body: { p_name: "Dot 두 번째(합성)", p_icon: "🗂️" } });
  const wsAll = await rest("workspaces?select=id,name");
  const byName = Object.fromEntries(wsAll.map((w) => [w.name, w.id]));
  const pagesBefore = await pageSnapshot();

  const browser = await chromium.launch();
  const desk = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const dotCtx = await browser.newContext({ viewport: { width: 1280, height: 860 } });

  // ---------- Dot saves an order first ----------
  const d = await login(dotCtx, "dot@example.test");
  let dotSaved;
  await check("Dot: 끄는 동안 목록 순서가 바로 바뀌고(저장 전), 놓으면 저장", async () => {
    const start = await names(d);
    assert.equal(start.length, 2);
    assert.equal(await d.locator('[role="listbox"]:visible button[aria-label*="이동"]').count(), 0, "↑↓ 버튼 없음");
    const srvBefore = await serverOrder(dotToken);
    const urlBefore = d.url();
    await dragRow(d, start[0], start[1], async () => {
      assert.deepEqual(await optNames(d), [start[1], start[0]], "끄는 중에 이미 바뀐 순서");
      assert.deepEqual(await serverOrder(dotToken), srvBefore, "놓기 전엔 저장 안 함");
    });
    await d.waitForTimeout(800);
    dotSaved = await optNames(d);
    assert.deepEqual(dotSaved, [start[1], start[0]]);
    assert.equal(d.url(), urlBefore, "끌기 끝의 클릭으로 이동하지 않음");
    assert.deepEqual(dotSaved, [start[1], start[0]]);
    const srv = await serverOrder(dotToken);
    assert.equal(srv.length, 2, "서버에 Dot 행 2개");
    await closeMenu(d);
  });
  const dotRowsBefore = JSON.stringify(await rest("user_workspace_prefs?select=*&order=workspace_id", { token: dotToken }));

  // ---------- Minsu (desktop) ----------
  const p = await login(desk, "minsu@example.test");
  let before;
  await check("민수: 메뉴에 내 워크스페이스 4개, 안내 문구", async () => {
    before = await names(p);
    assert.equal(before.length, 4, before.join("|"));
    assert.ok(await p.locator('[role="listbox"]:visible .nb-ws-hint-fine').isVisible(), "데스크톱 안내");
  });
  await check("민수: Alt+↓로 첫 항목을 두 번째로, 포커스가 따라감", async () => {
    await opts(p).first().focus();
    await p.keyboard.press("Alt+ArrowDown");
    await p.waitForTimeout(800);
    const after = await optNames(p);
    assert.deepEqual(after.slice(0, 2), [before[1], before[0]]);
    const focused = await p.evaluate(() => document.activeElement?.getAttribute("role") === "option" ? document.activeElement.querySelectorAll("span")[1].textContent.trim() : null);
    assert.equal(focused, before[0]);
    await closeMenu(p);
  });
  await check("민수: 새로고침 후 유지 + 서버 저장 순서와 일치", async () => {
    await reload(p);
    const now = await names(p);
    assert.deepEqual(now.slice(0, 2), [before[1], before[0]]);
    const srv = await serverOrder(minsuToken);
    assert.deepEqual(srv, now.map((n) => byName[n]));
    await closeMenu(p);
  });
  await check("민수: 마우스로 끌어서 마지막을 맨 위로, 새로고침 후 유지", async () => {
    const start = await names(p);
    await opts(p).nth(start.length - 1).dragTo(opts(p).nth(0));
    await p.waitForTimeout(800);
    assert.equal((await optNames(p))[0], start[start.length - 1]);
    await closeMenu(p);
    await reload(p);
    assert.equal((await names(p))[0], start[start.length - 1]);
    await closeMenu(p);
  });
  await check("민수: 공유 워크스페이스(Dot 공유)를 끌어서 맨 위로 — 지나가는 줄마다 순서가 바로 바뀜", async () => {
    const urlBefore = p.url();
    let cur = await names(p);
    if (cur[0] === "Dot 공유(합성)") { await dragRow(p, "Dot 공유(합성)", cur[1]); cur = await optNames(p); }
    const from = cur.indexOf("Dot 공유(합성)");
    const a = await opts(p).filter({ hasText: "Dot 공유(합성)" }).boundingBox();
    const top = await opts(p).first().boundingBox();
    await p.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
    await p.mouse.down();
    const seen = [];
    for (let i = 1; i <= 12; i++) {
      await p.mouse.move(a.x + a.width / 2, a.y + a.height / 2 + ((top.y + 4 - (a.y + a.height / 2)) * i) / 12);
      const idx = (await optNames(p)).indexOf("Dot 공유(합성)");
      if (seen[seen.length - 1] !== idx) seen.push(idx);
    }
    await p.mouse.up();
    assert.deepEqual(seen, [...Array(from + 1).keys()].reverse(), `끄는 중 위치 변화: ${seen}`);
    await p.waitForTimeout(800);
    assert.equal((await optNames(p))[0], "Dot 공유(합성)");
    assert.equal(p.url(), urlBefore, "끌기 끝의 클릭으로 이동하지 않음");
    await closeMenu(p);
    await reload(p);
    assert.equal((await names(p))[0], "Dot 공유(합성)");
  });
  await check("민수: 끄는 중 Esc → 원래 순서로, 저장 없음", async () => {
    const start = await names(p);
    const srv = await serverOrder(minsuToken);
    await dragRow(p, start[0], start[start.length - 1], async () => {
      assert.notDeepEqual(await optNames(p), start);
      await p.keyboard.press("Escape");
      assert.deepEqual(await optNames(p), start);
    });
    await p.waitForTimeout(800);
    assert.deepEqual(await optNames(p), start);
    assert.deepEqual(await serverOrder(minsuToken), srv);
    await closeMenu(p);
  });
  await check("민수: 항목을 누르면 그 워크스페이스로 이동(기존 동작 유지)", async () => {
    await openMenu(p);
    await opts(p).filter({ hasText: "세 번째(합성)" }).click();
    await p.waitForURL(new RegExp(`/w/${byName["세 번째(합성)"]}`));
  });
  await check("다른 사용자 불변: Dot 화면 순서·서버 행 그대로, 민수 행은 안 보임", async () => {
    await reload(d);
    assert.deepEqual(await names(d), dotSaved);
    await closeMenu(d);
    const nowRows = JSON.stringify(await rest("user_workspace_prefs?select=*&order=workspace_id", { token: dotToken }));
    assert.equal(nowRows, dotRowsBefore);
    const dotSees = await rest("user_workspace_prefs?select=user_id", { token: dotToken });
    assert.ok(dotSees.every((r) => r.user_id !== JSON.parse(atob(minsuToken.split(".")[1])).sub));
    const forged = await fetch(`${SB}/rest/v1/user_workspace_prefs?user_id=eq.${JSON.parse(atob(minsuToken.split(".")[1])).sub}`, {
      method: "PATCH", headers: { apikey: SERVICE, Authorization: `Bearer ${dotToken}`, "Content-Type": "application/json", Prefer: "return=representation" },
      body: JSON.stringify({ sort_order: 99 }),
    });
    assert.equal(JSON.stringify(await forged.json()), "[]", "Dot은 민수 순서를 못 바꿈");
  });

  // ---------- Phone ----------
  const IPHONE = { ...devices["iPhone 13"] };
  delete IPHONE.defaultBrowserType;
  const phone = await browser.newContext(IPHONE);
  const m = await phone.newPage();
  m.on("pageerror", (e) => results.push(`pageerror(m) ${e.message.slice(0, 160)}`));
  await m.goto(`${APP}/login`);
  await m.fill("input[type=email]", "minsu@example.test");
  await m.fill("input[type=password]", PW);
  await m.tap('button:has-text("로그인")');
  await m.waitForURL(/\/w\/[0-9a-f-]{36}/, { timeout: 90000 });
  let mBefore;
  await check("모바일: 메뉴 → 워크스페이스 전환 → 끌기 손잡이가 항상 보이고 잡기 쉬운 크기", async () => {
    await m.tap('button[title="메뉴"]');
    await m.waitForTimeout(400);
    await m.tap('button[aria-label="워크스페이스 전환"]:visible');
    await m.waitForSelector('[role="listbox"]:visible [role="option"]');
    mBefore = await optNames(m);
    assert.equal(await m.locator('[role="listbox"]:visible button[aria-label*="이동"]').count(), 0, "↑↓ 버튼 없음");
    const grip = row(m, mBefore[0]).locator(".nb-ws-grip");
    const st = await grip.evaluate((b) => ({ op: Number(getComputedStyle(b).opacity), w: b.getBoundingClientRect().width, h: b.getBoundingClientRect().height }));
    assert.ok(st.op > 0.5, "터치 화면에서는 손잡이가 늘 보임");
    assert.ok(await m.locator('[role="listbox"]:visible .nb-ws-hint-touch').isVisible(), "터치용 안내");
    assert.ok(st.w >= 32 && st.h >= 32, `손잡이 크기 ${st.w}x${st.h}`);
    const overflow = await m.evaluate(() => {
      const lb = [...document.querySelectorAll('[role="listbox"]')].find((x) => x.offsetParent);
      const r = lb.getBoundingClientRect();
      return { right: r.right, vw: window.innerWidth, sw: lb.scrollWidth, cw: lb.clientWidth };
    });
    assert.ok(overflow.right <= overflow.vw && overflow.sw <= overflow.cw + 1, JSON.stringify(overflow));
    if (SHOTS) await m.screenshot({ path: `${SHOTS}/ws-order-mobile.png` });
  });
  await check("모바일: 손잡이를 손가락으로 끌면 끄는 동안 순서가 바뀌고, 새로고침 후 유지", async () => {
    await touchDragRow(m, mBefore[0], mBefore[1], async () => {
      assert.deepEqual((await optNames(m)).slice(0, 2), [mBefore[1], mBefore[0]], "끄는 중에 이미 바뀐 순서");
    });
    await m.waitForTimeout(800);
    const after = await optNames(m);
    assert.deepEqual(after.slice(0, 2), [mBefore[1], mBefore[0]]);
    await m.reload();
    await m.waitForSelector('button[title="메뉴"]', { timeout: 60000 });
    await m.tap('button[title="메뉴"]');
    await m.waitForTimeout(400);
    await m.tap('button[aria-label="워크스페이스 전환"]:visible');
    await m.waitForSelector('[role="listbox"]:visible [role="option"]');
    assert.deepEqual((await optNames(m)).slice(0, 2), [mBefore[1], mBefore[0]]);
  });
  await check("데스크톱: 손잡이는 평소 숨겨져 있고 줄에 올리면 보임, ↑↓ 버튼 없음", async () => {
    await openMenu(p);
    const grip = p.locator('[role="listbox"]:visible .nb-ws-grip').first();
    assert.equal(await grip.evaluate((e) => getComputedStyle(e).opacity), "0");
    await p.locator('[role="listbox"]:visible [data-ws-row]').first().hover();
    await p.waitForTimeout(200);
    assert.ok(Number(await grip.evaluate((e) => getComputedStyle(e).opacity)) > 0.5);
    assert.equal(await p.locator('[role="listbox"]:visible button[aria-label*="이동"]').count(), 0);
    await closeMenu(p);
  });
  await check("기존 문서 변경 없음: 순서 조작 전후 기존 pages 내용·수정 시각 동일", async () => {
    const now = JSON.parse(await pageSnapshot()), was = JSON.parse(pagesBefore);
    // Opening a workspace for the first time creates its 홈 page (existing behaviour on main) — new rows only.
    const added = now.filter((r) => !was.some((x) => x.id === r.id));
    assert.ok(added.every((r) => r.title === "홈"), `예상 밖 새 행: ${added.map((r) => r.title).join(",")}`);
    const changed = was.filter((r) => JSON.stringify(r) !== JSON.stringify(now.find((x) => x.id === r.id)));
    assert.equal(changed.length, 0, changed.map((r) => r.title).join(", "));
  });

  await browser.close();
  console.log(results.join("\n"));
  console.log(`\n${passed}/${results.filter((r) => !r.startsWith("pageerror")).length} passed`);
  process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
})().catch((e) => { console.error(e); console.log(results.join("\n")); process.exit(1); });
