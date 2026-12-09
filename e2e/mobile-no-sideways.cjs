/* eslint-disable @typescript-eslint/no-require-imports -- plain Node script, run with `node` */
/**
 * iPhone web app: the page body never pans sideways; wide tables and code scroll inside themselves.
 * LOCAL Supabase stack + synthetic users and a synthetic page only (fixture: e2e/reset-local.sh +
 * seed-phase1.sql from feature/workspace-revamp). Chromium's iPhone emulation (WebKit isn't installed here).
 *
 *   APP=http://localhost:3129 SB_URL=http://127.0.0.1:54321 SB_SERVICE=<local service key> node e2e/mobile-no-sideways.cjs
 */
const { chromium, devices } = require("playwright");
const assert = require("node:assert/strict");

const APP = process.env.APP || "http://localhost:3129";
const SB = process.env.SB_URL || "http://127.0.0.1:54321";
const SERVICE = process.env.SB_SERVICE;
const PW = "Synthetic!2026";
const SHOTS = process.env.SHOTS || null;
if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(SB) || !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(APP)) throw new Error("refusing: local only");

let passed = 0;
const results = [];
async function check(name, fn) {
  try { await fn(); passed++; results.push(`ok   ${name}`); }
  catch (e) { results.push(`FAIL ${name}: ${String(e.message).split("\n").slice(0, 3).join(" / ").slice(0, 300)}`); }
}
async function rest(path, { method = "GET", body } = {}) {
  const r = await fetch(`${SB}/rest/v1/${path}`, {
    method, headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json", Prefer: "return=representation" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await r.text();
  return t ? JSON.parse(t) : null;
}
const t = (text) => [{ type: "text", text, styles: {} }];

async function login(b, opts) {
  const ctx = await b.newContext(opts);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => results.push(`pageerror ${e.message.slice(0, 160)}`));
  await p.goto(`${APP}/login`);
  await p.fill("input[type=email]", "minsu@example.test");
  await p.fill("input[type=password]", PW);
  await p.getByRole("button", { name: "로그인", exact: true }).click();
  await p.waitForURL(/\/w\/[0-9a-f-]{36}/, { timeout: 90000 });
  return p;
}
/** A finger swipe (real touch events) starting inside `locator`, moving left by `dx`. */
async function swipeLeft(p, locator, dx = 250) {
  const box = await locator.boundingBox();
  const x0 = Math.round(Math.min(box.x + box.width - 20, box.x + box.width / 2 + dx / 2));
  const y = Math.round(box.y + Math.min(box.height / 2, 40));
  const cdp = await p.context().newCDPSession(p);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: x0, y }] });
  for (let i = 1; i <= 12; i++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: x0 - Math.round((dx * i) / 12), y }] });
    await p.waitForTimeout(16);
  }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await p.waitForTimeout(400);
  await cdp.detach();
}
const pageShift = (p) => p.evaluate(() => {
  const sc = document.querySelector(".page-scroller");
  return { win: window.scrollX, doc: document.scrollingElement.scrollLeft, sc: sc.scrollLeft, scWide: sc.scrollWidth - sc.clientWidth,
    docWide: document.documentElement.scrollWidth - window.innerWidth };
});

(async () => {
  assert.ok(SERVICE, "SB_SERVICE required");
  const [ws] = await rest("workspaces?select=id,created_by&name=eq.개인 노트(합성)");
  const cells = (r) => Array.from({ length: 6 }, (_, c) => t(`행${r} 열${c} 셀 내용`));
  const content = [
    { id: "p1", type: "paragraph", props: {}, content: t("가로 밀림 점검 문서(합성)"), children: [] },
    { id: "p2", type: "paragraph", props: {}, content: t("https://example.test/" + "very-long-unbroken-path-segment-".repeat(6)), children: [] },
    { id: "p3", type: "paragraph", props: {}, content: t("A".repeat(140)), children: [] },
    { id: "tb", type: "table", props: {}, content: { type: "tableContent", rows: [0, 1, 2].map((r) => ({ cells: cells(r) })) }, children: [] },
    // Saved column widths (set by dragging on desktop): phones squeezed these columns to ~40px before.
    { id: "tb2", type: "table", props: {}, content: { type: "tableContent", columnWidths: Array(8).fill(160), rows: [0, 1].map((r) => ({ cells: Array.from({ length: 8 }, (_, c) => t(`넓은 표 ${r}-${c} 내용입니다`)) })) }, children: [] },
    { id: "cb", type: "codeBlock", props: { language: "javascript" }, content: t("const veryLongLine = " + "'abcdefghij'.repeat(30) + ".repeat(4) + "1;\nconst b = 2;"), children: [] },
    { id: "p4", type: "paragraph", props: {}, content: t("끝 문단"), children: [] },
  ];
  const [page] = await rest("pages", { method: "POST", body: { workspace_id: ws.id, kind: "doc", title: "가로 밀림 점검(합성)", content, created_by: ws.created_by, updated_by: ws.created_by, position: 9 } });
  const url = `${APP}/w/${ws.id}/p/${page.id}`;

  const b = await chromium.launch();
  for (const dev of ["iPhone 13", "iPhone SE"]) {
    const { defaultBrowserType, ...opts } = devices[dev]; void defaultBrowserType;
    const p = await login(b, opts);
    await p.goto(url); await p.waitForSelector(".bn-editor"); await p.waitForTimeout(1200);
    const table = p.locator('.bn-editor [data-content-type="table"] .tableWrapper').first();
    const pre = p.locator('.bn-editor [data-content-type="codeBlock"] > pre');

    await check(`${dev}: 페이지 폭이 화면보다 넓지 않음 (긴 URL·단어 포함)`, async () => {
      const s = await pageShift(p);
      assert.ok(s.docWide <= 0 && s.scWide <= 0, JSON.stringify(s));
    });
    await check(`${dev}: 표는 열 폭을 유지하고 표 안에서만 좌우로 스크롤`, async () => {
      const m = await table.evaluate((w) => ({ sw: w.scrollWidth, cw: w.clientWidth, cell: w.querySelector("td").getBoundingClientRect().width }));
      assert.ok(m.sw > m.cw, `표가 내부 스크롤 가능해야 함 ${JSON.stringify(m)}`);
      assert.ok(m.cell >= 100, `셀이 읽을 수 있는 폭 ${m.cell}`);
      await table.scrollIntoViewIfNeeded();
      await swipeLeft(p, table);
      const sl = await table.evaluate((w) => w.scrollLeft);
      assert.ok(sl > 0, "표를 손가락으로 밀면 표가 스크롤됨");
      const s = await pageShift(p);
      assert.deepEqual([s.win, s.doc, s.sc], [0, 0, 0], "페이지는 그대로");
    });
    await check(`${dev}: 열 폭이 저장된 넓은 표도 칸이 찌그러지지 않고 표 안에서 스크롤`, async () => {
      const t2 = p.locator('.bn-editor [data-content-type="table"] .tableWrapper').nth(1);
      const m = await t2.evaluate((w) => ({ sw: w.scrollWidth, cw: w.clientWidth, cell: w.querySelector("td").getBoundingClientRect().width }));
      assert.ok(m.cell >= 100 && m.sw > m.cw, JSON.stringify(m));
      const s = await pageShift(p);
      assert.ok(s.docWide <= 0 && s.scWide <= 0, JSON.stringify(s));
    });
    await check(`${dev}: 코드 블록은 줄바꿈 없이 블록 안에서 좌우 스크롤`, async () => {
      await pre.scrollIntoViewIfNeeded();
      const m = await pre.evaluate((e) => ({ sw: e.scrollWidth, cw: e.clientWidth, h: e.getBoundingClientRect().height }));
      assert.ok(m.sw > m.cw, `코드 내부 스크롤 ${JSON.stringify(m)}`);
      assert.ok(m.h < 140, `긴 줄이 접히지 않음(2줄 높이) ${m.h}`);
      await swipeLeft(p, pre);
      assert.ok(await pre.evaluate((e) => e.scrollLeft) > 0, "코드가 스크롤됨");
      const s = await pageShift(p);
      assert.deepEqual([s.win, s.doc, s.sc], [0, 0, 0], "페이지는 그대로");
    });
    await check(`${dev}: 본문 문단에서 옆으로 밀어도 페이지가 밀리지 않음`, async () => {
      const para = p.locator(".bn-inline-content", { hasText: "끝 문단" });
      await para.scrollIntoViewIfNeeded();
      await swipeLeft(p, para, 300);
      await p.evaluate(() => { const sc = document.querySelector(".page-scroller"); sc.scrollLeft = 200; window.scrollTo(200, window.scrollY); });
      const s = await pageShift(p);
      assert.deepEqual([s.win, s.doc, s.sc], [0, 0, 0], JSON.stringify(s));
    });
    await check(`${dev}: 오른쪽 끝 표 칸을 눌러 편집해도 페이지는 제자리, 표만 이동`, async () => {
      await table.evaluate((w) => { w.scrollLeft = w.scrollWidth; });
      await p.locator('.bn-editor [data-content-type="table"] td').nth(5).tap();
      await p.waitForTimeout(400);
      const s = await pageShift(p);
      assert.deepEqual([s.win, s.doc, s.sc], [0, 0, 0], JSON.stringify(s));
      if (SHOTS) await p.screenshot({ path: `${SHOTS}/no-sideways-${dev.replace(/\s/g, "")}.png` });
    });
    await check(`${dev}: / 메뉴는 화면 안에 보임`, async () => {
      await p.locator(".bn-inline-content", { hasText: "끝 문단" }).tap();
      await p.keyboard.press("End");
      await p.keyboard.type("/");
      const menu = p.locator(".bn-suggestion-menu");
      await menu.waitFor({ timeout: 5000 });
      const box = await menu.boundingBox();
      const vw = await p.evaluate(() => innerWidth);
      assert.ok(box.x >= 0 && box.x + box.width <= vw + 1, JSON.stringify(box));
      await p.keyboard.press("Escape");
      await p.keyboard.press("Backspace");
    });
    await p.context().close();
  }

  const desk = await login(b, { viewport: { width: 1280, height: 860 } });
  await check("데스크톱: 휴대폰 전용 규칙이 적용되지 않음(표·코드 기존 배치 그대로)", async () => {
    await desk.goto(url); await desk.waitForSelector(".bn-editor"); await desk.waitForTimeout(800);
    const m = await desk.evaluate(() => {
      const tb = document.querySelector(".bn-editor table"), td = tb.querySelector("td");
      const sc = document.querySelector(".page-scroller");
      return { tl: getComputedStyle(tb).tableLayout, tdMin: getComputedStyle(td).minWidth, scOx: getComputedStyle(sc).overflowX };
    });
    assert.equal(m.tl, "fixed");
    assert.notEqual(m.tdMin, "112px");
    assert.equal(m.scOx, "auto", "데스크톱 스크롤러는 기존(overflow-y:auto → x도 auto)");
  });
  await check("보고 밀어 보는 동안 문서 글이 바뀌지 않음 (/ 입력은 지움)", async () => {
    const [now] = await rest(`pages?select=content&id=eq.${page.id}`);
    // The editor normalises block props/table cells on open (existing behaviour); compare the text itself.
    const texts = (blocks) => { const out = []; JSON.stringify(blocks, (k, v) => { if (k === "text" && typeof v === "string") out.push(v); return v; }); return out; };
    assert.deepEqual(texts(now.content), texts(content));
  });

  await b.close();
  console.log(results.join("\n"));
  console.log(`\n${passed}/${results.filter((r) => !r.startsWith("pageerror")).length} passed`);
  process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
})().catch((e) => { console.error(e); console.log(results.join("\n")); process.exit(1); });
