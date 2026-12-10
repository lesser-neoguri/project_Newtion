/* eslint-disable @typescript-eslint/no-require-imports -- plain Node script, run with `node` */
/**
 * Dragging a block by its handle moves it live: the block jumps into place while the pointer is still
 * held (text blocks and Newtion's own blocks alike), another editor's open tab sees it move before the
 * drop, and the saved page has the new order with the same block ids, content and nothing doubled.
 * A click on the handle still opens its menu. Viewers get no handle.
 * Phones (iPhone 13 emulation): tapping a block shows a grip; dragging it with a finger moves the block
 * live the same way; typing hides the grip.
 * LOCAL Supabase + synthetic users only. Run e2e/reset-local.sh first.
 *   APP=http://localhost:3129 SB_URL=http://127.0.0.1:54321 SB_SERVICE=<local> node e2e/block-live-drag.cjs
 */
const { chromium, devices } = require("playwright");
const assert = require("node:assert/strict");

const APP = process.env.APP || "http://localhost:3129";
const SB = process.env.SB_URL || "http://127.0.0.1:54321";
const SERVICE = process.env.SB_SERVICE;
const PW = "Synthetic!2026";
if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(SB) || !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(APP)) throw new Error("refusing: local only");

const results = [];
async function check(name, fn) {
  try { await fn(); results.push(`ok   ${name}`); }
  catch (e) { results.push(`FAIL ${name}: ${String(e.message).split("\n").slice(0, 10).join(" / ").slice(0, 1200)}`); }
}
async function rest(p, { method = "GET", body } = {}) {
  const r = await fetch(`${SB}/rest/v1/${p}`, {
    method, headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json", Prefer: "return=representation" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await r.text();
  if (!r.ok) throw new Error(`${r.status} ${t}`);
  return t ? JSON.parse(t) : null;
}
const IPHONE = { ...devices["iPhone 13"] };
delete IPHONE.defaultBrowserType;
async function login(b, email, phone = false) {
  const ctx = await b.newContext(phone ? IPHONE : { viewport: { width: 1280, height: 1000 } });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => results.push(`pageerror ${e.message.slice(0, 160)}`));
  await p.goto(`${APP}/login`);
  await p.fill("input[type=email]", email);
  await p.fill("input[type=password]", PW);
  await p.getByRole("button", { name: "로그인", exact: true }).click();
  await p.waitForURL(/\/w(\/|$|\?)/, { timeout: 90000 });
  return p;
}
/** Top-level block ids in screen order. */
const order = (p) => p.locator(".bn-editor").first().evaluate((ed) => [...ed.querySelectorAll(":scope > .bn-block-group > .bn-block-outer")].map((e) => e.dataset.id));
const blockBox = (p, id) => p.locator(`.bn-editor .bn-block-outer[data-id="${id}"] > .bn-block .bn-block-content`).first().boundingBox();
async function handleOf(p, id) {
  const r = await blockBox(p, id);
  await p.mouse.move(r.x + 20, r.y + Math.min(r.height / 2, 12));
  const h = p.locator('.bn-side-menu [data-test="dragHandle"]');
  await h.waitFor({ timeout: 5000 });
  await p.waitForTimeout(150); // the side menu settles on this block
  return h.boundingBox();
}
/** Press the handle of `id`, move in steps to the lower/upper part of `to`, run `during`, release. */
async function dragBlock(p, id, to, half, during) {
  const h = await handleOf(p, id);
  const x = h.x + h.width / 2, y0 = h.y + h.height / 2;
  await p.mouse.move(x, y0);
  await p.mouse.down();
  const t = await blockBox(p, to);
  const y1 = t.y + t.height * (half === "after" ? 0.8 : 0.2);
  for (let i = 1; i <= 15; i++) { await p.mouse.move(x, y0 + ((y1 - y0) * i) / 15); await p.waitForTimeout(15); }
  if (during) await during();
  await p.mouse.up();
}
const text = (id, t, styles = {}) => ({ id, type: "paragraph", props: {}, content: [{ type: "text", text: t, styles }], children: [] });

(async () => {
  const ws = await rest("workspaces?select=id,name,created_by");
  const shared = ws.find((w) => w.name === "Dot 공유(합성)");
  const content = [
    text("bA", "가 문단(합성)", { bold: true }),
    { id: "bB", type: "heading", props: { level: 2 }, content: [{ type: "text", text: "나 제목(합성)", styles: {} }], children: [] },
    { id: "bC", type: "calendar", props: { data: JSON.stringify({ tz: "Asia/Seoul", month: "2026-12", events: [] }) }, children: [] },
    { ...text("bD", "라 문단(합성)"), children: [text("bD1", "라 안쪽 문단(합성)")] },
    text("bE", "마 문단(합성)"),
  ];
  const [page] = await rest("pages", { method: "POST", body: { workspace_id: shared.id, kind: "doc", title: "블록 끌기(합성)", content, created_by: shared.created_by, updated_by: shared.created_by, position: 95 } });
  const url = `${APP}/w/${shared.id}/p/${page.id}`;
  const saved = async () => (await rest(`pages?id=eq.${page.id}&select=content`))[0].content;
  async function waitSaved(ids) {
    let c;
    for (let i = 0; i < 40; i++) { c = await saved(); if (JSON.stringify(c.map((x) => x.id)) === JSON.stringify(ids)) return c; await new Promise((r) => setTimeout(r, 300)); }
    throw new Error(`saved order ${c.map((x) => x.id)} != ${ids}`);
  }

  const b = await chromium.launch();
  const m = await login(b, "minsu@example.test");
  await m.goto(url);
  await m.locator(".bn-editor", { hasText: "마 문단(합성)" }).waitFor({ timeout: 30000 });
  await m.locator('.bn-editor [data-content-type="calendar"]').waitFor();
  await waitSaved(["bA", "bB", "bC", "bD", "bE"]); // first editor seeds the live doc
  const d = await login(b, "dot@example.test");
  await d.goto(url);
  await d.locator(".bn-editor", { hasText: "마 문단(합성)" }).waitFor({ timeout: 30000 });
  await d.waitForTimeout(1500);

  await check("문단을 끄는 동안 지나가는 블록마다 바로 자리가 바뀜 (놓기 전)", async () => {
    const seen = [];
    const h = await handleOf(m, "bA");
    const x = h.x + h.width / 2, y0 = h.y + h.height / 2;
    await m.mouse.move(x, y0);
    await m.mouse.down();
    const t = await blockBox(m, "bE");
    const y1 = t.y + t.height * 0.8;
    for (let i = 1; i <= 24; i++) {
      await m.mouse.move(x, y0 + ((y1 - y0) * i) / 24);
      await m.waitForTimeout(15);
      const pos = (await order(m)).indexOf("bA");
      if (seen[seen.length - 1] !== pos) seen.push(pos);
    }
    assert.deepEqual(await order(m), ["bB", "bC", "bD", "bE", "bA"], "놓기 전에 이미 맨 아래");
    // The other editor's tab already shows it, before the drop.
    await d.waitForFunction(() => [...document.querySelectorAll(".bn-editor > .bn-block-group > .bn-block-outer")].map((e) => e.dataset.id).join() === "bB,bC,bD,bE,bA", null, { timeout: 5000 });
    await m.mouse.up();
    assert.deepEqual(seen, [0, 1, 2, 3, 4], `끄는 중 위치: ${seen}`);
    assert.equal(await m.locator(".bn-drag-handle-menu").count(), 0, "끌기 끝에 메뉴가 열리지 않음");
  });
  await check("저장: 새 순서, 같은 id·내용(굵게 유지), 중복 없음", async () => {
    const c = await waitSaved(["bB", "bC", "bD", "bE", "bA"]);
    const a = c.find((x) => x.id === "bA");
    assert.deepEqual(a.content, [{ type: "text", text: "가 문단(합성)", styles: { bold: true } }]);
    assert.equal(JSON.stringify(c).split("가 문단(합성)").length - 1, 1);
    assert.equal(c.find((x) => x.id === "bC").props.data, content[2].props.data, "캘린더 데이터 그대로");
  });
  await check("캘린더(Newtion 블록)를 맨 위로 끌기: 끄는 중 바로 이동, 다른 편집자 화면에도", async () => {
    await dragBlock(m, "bC", "bB", "before", async () => {
      assert.deepEqual(await order(m), ["bC", "bB", "bD", "bE", "bA"]);
      await d.waitForFunction(() => [...document.querySelectorAll(".bn-editor > .bn-block-group > .bn-block-outer")].map((e) => e.dataset.id).join() === "bC,bB,bD,bE,bA", null, { timeout: 5000 });
    });
    await waitSaved(["bC", "bB", "bD", "bE", "bA"]);
    assert.equal(await m.locator('.bn-editor [data-content-type="calendar"]').count(), 1);
  });
  await check("반대편 편집자(Dot)가 끌어도 민수 화면에 실시간 반영", async () => {
    await dragBlock(d, "bE", "bB", "before", async () => {
      await m.waitForFunction(() => [...document.querySelectorAll(".bn-editor > .bn-block-group > .bn-block-outer")].map((e) => e.dataset.id).join() === "bC,bE,bB,bD,bA", null, { timeout: 5000 });
    });
    await waitSaved(["bC", "bE", "bB", "bD", "bA"]);
  });
  await check("들여쓴 하위 블록(하나뿐)을 밖으로 끌어내기: 바로 이동, 빈 하위 그룹 안 남음", async () => {
    await dragBlock(m, "bD1", "bC", "before", async () => {
      assert.deepEqual(await order(m), ["bD1", "bC", "bE", "bB", "bD", "bA"]);
    });
    const c = await waitSaved(["bD1", "bC", "bE", "bB", "bD", "bA"]);
    assert.deepEqual(c.find((x) => x.id === "bD").children, []);
    assert.equal(c.find((x) => x.id === "bD1").content[0].text, "라 안쪽 문단(합성)");
  });
  await check("손잡이를 그냥 누르면 메뉴가 열리고 블록은 그대로", async () => {
    const before = await order(m);
    const h = await handleOf(m, "bD");
    await m.mouse.click(h.x + h.width / 2, h.y + h.height / 2);
    await m.locator(".bn-drag-handle-menu").waitFor({ timeout: 5000 });
    assert.deepEqual(await order(m), before);
    await m.keyboard.press("Escape");
  });
  await check("뷰어에게는 끌기 손잡이 없음", async () => {
    const v = await login(b, "viewer@example.test");
    await v.goto(url);
    await v.locator(".bn-editor", { hasText: "마 문단(합성)" }).waitFor({ timeout: 30000 });
    const r = await blockBox(v, "bD");
    await v.mouse.move(r.x + 20, r.y + 8);
    await v.waitForTimeout(600);
    assert.equal(await v.locator('.bn-side-menu [data-test="dragHandle"]').count(), 0);
  });

  // ---------- Phone ----------
  const ids = (p) => p.evaluate(() => [...document.querySelectorAll(".bn-editor > .bn-block-group > .bn-block-outer")].map((e) => e.dataset.id).join());
  const ph = await login(b, "minsu@example.test", true);
  await ph.goto(url);
  await ph.locator(".bn-editor", { hasText: "마 문단(합성)" }).waitFor({ timeout: 30000 });
  await ph.waitForTimeout(1500);
  const grip = (id) => ph.locator(`[data-touch-block-grip="${id}"]`);
  /** Finger on the grip of `id`, moved in steps to the upper/lower part of `to`; `during` runs before lifting. */
  async function fingerDrag(id, to, half, during) {
    const g = await grip(id).boundingBox();
    const t = await blockBox(ph, to);
    const cdp = await ph.context().newCDPSession(ph);
    const x = g.x + g.width / 2, y0 = g.y + g.height / 2, y1 = t.y + t.height * (half === "after" ? 0.8 : 0.2);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y: y0 }] });
    for (let i = 1; i <= 15; i++) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y0 + ((y1 - y0) * i) / 15 }] });
      await ph.waitForTimeout(20);
    }
    if (during) await during();
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await cdp.detach();
  }
  await check("폰: 블록을 탭하면 왼쪽에 끌기 손잡이 (화면 안, 가로 밀림 없음, 잡기 쉬운 크기)", async () => {
    assert.equal(await ph.locator('.bn-side-menu [data-test="dragHandle"]').count(), 0, "폰에는 마우스용 메뉴 없음");
    await ph.locator('.bn-editor [data-content-type="heading"]').tap();
    await grip("bB").waitFor({ timeout: 5000 });
    const g = await grip("bB").boundingBox();
    const h = await blockBox(ph, "bB");
    assert.ok(g.x >= 0 && g.x + g.width <= 390, `손잡이 위치 ${g.x}`);
    assert.ok(g.width >= 18 && g.height >= 40, `손잡이 크기 ${g.width}x${g.height}`);
    assert.ok(g.x + g.width <= h.x + 2, `손잡이가 글자를 가리지 않음 (${g.x + g.width} > ${h.x})`);
    assert.ok(g.y < h.y + h.height && g.y + g.height > h.y, "손잡이가 그 블록 줄에");
    assert.ok(await ph.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "가로 밀림 없음");
  });
  await check("폰: 손잡이를 손가락으로 끌면 끄는 동안 바로 이동, 데스크톱 편집자 화면에도 실시간", async () => {
    const start = (await ids(ph)).split(",");
    const last = start[start.length - 1];
    const want = [...start.filter((x) => x !== "bB"), "bB"].join();
    await fingerDrag("bB", last, "after", async () => {
      assert.equal(await ids(ph), want, "놓기 전에 이미 맨 아래");
      await m.waitForFunction((w) => [...document.querySelectorAll(".bn-editor > .bn-block-group > .bn-block-outer")].map((e) => e.dataset.id).join() === w, want, { timeout: 5000 });
      assert.ok(await grip("bB").isVisible(), "끄는 동안 손잡이가 블록을 따라감");
    });
    await waitSaved(want.split(","));
  });
  await check("폰: 캘린더(Newtion 블록)도 탭하면 손잡이, 끌어서 맨 위로", async () => {
    await ph.locator('.bn-editor [data-content-type="calendar"]').tap({ position: { x: 4, y: 4 } });
    await grip("bC").waitFor({ timeout: 5000 });
    const first = (await ids(ph)).split(",")[0];
    const want = ["bC", ...(await ids(ph)).split(",").filter((x) => x !== "bC")].join();
    await fingerDrag("bC", first, "before", async () => assert.equal(await ids(ph), want));
    await waitSaved(want.split(","));
  });
  await check("폰: 글을 입력하면 손잡이가 사라짐", async () => {
    await ph.locator(".bn-editor [data-content-type=paragraph]", { hasText: "라 문단(합성)" }).first().tap();
    await grip("bD").waitFor({ timeout: 5000 });
    await ph.keyboard.type("!");
    await grip("bD").waitFor({ state: "detached", timeout: 3000 });
  });
  await check("폰 뷰어: 손잡이 없음", async () => {
    const pv = await login(b, "viewer@example.test", true);
    await pv.goto(url);
    await pv.locator(".bn-editor", { hasText: "마 문단(합성)" }).waitFor({ timeout: 30000 });
    await pv.locator('.bn-editor [data-content-type="heading"]').tap();
    await pv.waitForTimeout(800);
    assert.equal(await pv.locator("[data-touch-block-grip]").count(), 0);
  });

  await b.close();
  console.log(results.join("\n"));
  if (results.some((r) => !r.startsWith("ok"))) process.exit(1);
})().catch((e) => { console.error(e); console.log(results.join("\n")); process.exit(1); });
