/* eslint-disable @typescript-eslint/no-require-imports -- plain Node script, run with `node` */
/**
 * "계산 표" block (Excel-like formulas) through the real editor. LOCAL Supabase + synthetic users only.
 *   APP=http://localhost:3129 SB_URL=http://127.0.0.1:54321 SB_SERVICE=<local> node e2e/sheet.cjs
 * Run e2e/reset-local.sh first.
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
async function login(b, email, opts = { viewport: { width: 1280, height: 860 } }) {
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
const cell = (p, a) => p.locator(`[data-cell="${a}"]`).first();
const shown = async (p, a) => (await cell(p, a).innerText()).trim();
async function savedSheet(pageId) {
  const [row] = await rest(`pages?id=eq.${pageId}&select=content`);
  const blk = (row.content || []).find((x) => x.type === "sheet");
  return blk ? JSON.parse(blk.props.data) : null;
}
async function waitSaved(pageId, pred, ms = 12000) {
  const t0 = Date.now();
  for (;;) {
    const d = await savedSheet(pageId);
    if (d && pred(d)) return d;
    if (Date.now() - t0 > ms) throw new Error(`not saved: ${JSON.stringify(d)?.slice(0, 200)}`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

(async () => {
  const [ws] = await rest("workspaces?select=id,created_by&name=eq.개인 노트(합성)");
  const [page] = await rest("pages", { method: "POST", body: { workspace_id: ws.id, kind: "doc", title: "계산 표 점검(합성)", content: [{ id: "p1", type: "paragraph", props: {}, content: [{ type: "text", text: "표 아래 문단", styles: {} }], children: [] }], created_by: ws.created_by, updated_by: ws.created_by, position: 60 } });
  const url = `${APP}/w/${ws.id}/p/${page.id}`;
  const b = await chromium.launch();
  const m = await login(b, "minsu@example.test");

  await check("/계산 표 로 블록 추가 → 예시 수식 계산 (금액·합계)", async () => {
    await m.goto(url);
    await m.locator(".bn-inline-content", { hasText: "표 아래 문단" }).click();
    await m.keyboard.press("Home");
    await m.keyboard.press("Enter");
    await m.keyboard.press("ArrowUp");
    await m.keyboard.type("/계산 표");
    await m.locator(".bn-suggestion-menu-item", { hasText: "계산 표" }).first().waitFor({ timeout: 5000 });
    await m.keyboard.press("Enter");
    await cell(m, "D4").waitFor({ timeout: 8000 });
    assert.equal(await shown(m, "D2"), "3000");
    assert.equal(await shown(m, "D4"), "6200");
    await waitSaved(page.id, (d) => d.cells.D4 === "=SUM(D2:D3)");
  });
  await check("칸 누르고 다시 눌러 편집 → Enter 저장 → 의존 칸 재계산, 저장됨", async () => {
    await cell(m, "B2").click();
    assert.equal(await m.locator("[data-sheet-addr]").innerText(), "B2");
    await cell(m, "B2").click();
    const input = m.locator('input[aria-label="B2 입력"]');
    await input.waitFor();
    await input.fill("5");
    await input.press("Enter");
    assert.equal(await shown(m, "D2"), "7500");
    assert.equal(await shown(m, "D4"), "10700");
    assert.equal(await m.locator("[data-sheet-addr]").innerText(), "B3", "Enter moves down");
    await waitSaved(page.id, (d) => d.cells.B2 === "5");
  });
  await check("키보드: 방향키 이동, 바로 타이핑으로 편집, Esc 취소, 수식 표시줄", async () => {
    await m.keyboard.press("ArrowRight");
    await m.keyboard.press("ArrowDown");
    assert.equal(await m.locator("[data-sheet-addr]").innerText(), "C4");
    await m.keyboard.press("ArrowRight");
    assert.equal(await m.locator("[data-sheet-formula]").innerText(), "=SUM(D2:D3)");
    await m.keyboard.press("ArrowLeft");
    await m.keyboard.type("9");
    await m.keyboard.press("Escape");
    assert.equal(await shown(m, "C4"), "");
    await m.keyboard.type("=1/0");
    await m.keyboard.press("Tab");
    assert.equal(await shown(m, "C4"), "#DIV/0!");
    assert.equal(await m.locator("[data-sheet-addr]").innerText(), "D4", "Tab moves right");
  });
  await check("순환 참조는 #CYCLE!, 모르는 함수는 #NAME?, 코드 실행 없음", async () => {
    await cell(m, "B4").click();
    await m.keyboard.type("=B4+D4");
    await m.keyboard.press("Enter");
    assert.equal(await shown(m, "B4"), "#CYCLE!");
    await cell(m, "A4").dblclick();
    await m.locator('input[aria-label="A4 입력"]').fill('=alert("x")');
    await m.keyboard.press("Enter");
    assert.equal(await shown(m, "A4"), "#NAME?");
  });
  await check("엑셀 범위 붙여넣기: 칸 채우고 표가 늘어남", async () => {
    await cell(m, "A5").count().then((n) => assert.equal(n, 0));
    await cell(m, "A4").click();
    await m.locator('[role="grid"][aria-label="계산 표"]').evaluate((el) => {
      const dt = new DataTransfer();
      dt.setData("text/plain", "사과\t3\t1000\t=B4*C4\n배\t2\t2000\t=B5*C5\n");
      el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    await cell(m, "D5").waitFor({ timeout: 5000 });
    assert.equal(await shown(m, "A4"), "사과");
    assert.equal(await shown(m, "D4"), "3000");
    assert.equal(await shown(m, "A5"), "배");
    assert.equal(await shown(m, "D5"), "4000");
    assert.equal(await cell(m, "A6").count(), 0, "grows only as far as the pasted range");
    await waitSaved(page.id, (x) => x.rows === 5 && x.cells.A5 === "배" && x.cells.D5 === "=B5*C5");
    // the editor did not also paste the text as new paragraphs
    assert.equal(await m.locator(".bn-inline-content", { hasText: "사과" }).count(), 0);
  });
  await check("함수 목록(ƒx) 표시", async () => {
    await m.getByRole("button", { name: "함수 ƒx" }).click();
    const help = m.locator("[data-sheet-help]");
    await help.waitFor();
    for (const f of ["SUM(", "AVERAGE(", "IF(", "ROUND(", "CONCAT(", "TODAY()", "#CYCLE!", "#DIV/0!"]) assert.match(await help.innerText(), new RegExp(f.replace(/[()!#]/g, (c) => "\\" + c)));
  });
  await check("새로고침 후에도 값·수식 유지", async () => {
    await m.waitForTimeout(1500);
    await m.reload();
    await cell(m, "D5").waitFor({ timeout: 15000 });
    assert.equal(await shown(m, "D4"), "3000");
    assert.equal(await shown(m, "D5"), "4000");
    assert.equal(await shown(m, "A5"), "배");
  });

  const v = await login(b, "viewer@example.test");
  await check("보기 전용(viewer): 계산 값은 보이고 편집은 안 됨", async () => {
    await v.goto(url);
    await cell(v, "D5").waitFor({ timeout: 15000 });
    assert.equal(await shown(v, "D5"), "4000");
    await cell(v, "B5").dblclick();
    await cell(v, "B5").click();
    await v.keyboard.type("7");
    assert.equal(await v.locator('input[aria-label="B5 입력"]').count(), 0);
    assert.equal(await v.getByRole("button", { name: "+ 행" }).count(), 0);
    assert.equal(await shown(v, "B5"), "2");
  });

  await check("휴대폰(iPhone 13 에뮬레이션): 페이지는 옆으로 안 밀리고 표만 가로 스크롤", async () => {
    const ctx = await b.newContext({ ...devices["iPhone 13"] });
    const p = await ctx.newPage();
    await p.goto(`${APP}/login`);
    await p.fill("input[type=email]", "minsu@example.test");
    await p.fill("input[type=password]", PW);
    await p.getByRole("button", { name: "로그인", exact: true }).click();
    await p.waitForURL(/\/w(\/|$|\?)/, { timeout: 90000 });
    await p.goto(url);
    await cell(p, "D5").waitFor({ timeout: 15000 });
    // widen the sheet past the screen
    await p.evaluate(() => window.scrollTo(0, 0));
    const r = await p.evaluate(() => {
      const g = document.querySelector('[role="grid"][aria-label="계산 표"]');
      g.scrollLeft = 9999;
      return { docWide: document.documentElement.scrollWidth - window.innerWidth, gridScrolls: g.scrollWidth > g.clientWidth, winX: window.scrollX };
    });
    assert.ok(r.docWide <= 1, JSON.stringify(r));
    assert.equal(r.winX, 0);
    // tapping a cell twice opens the editor with a 16px input (no iOS zoom)
    await cell(p, "A5").tap();
    await cell(p, "A5").tap();
    const fs = await p.locator('input[aria-label="A5 입력"]').evaluate((el) => getComputedStyle(el).fontSize);
    assert.equal(fs, "16px");
    await ctx.close();
  });

  await b.close();
  console.log(results.join("\n"));
  const ok = results.filter((x) => x.startsWith("ok")).length;
  console.log(`\n${ok}/${results.filter((x) => /^(ok|FAIL)/.test(x)).length} passed`);
  process.exit(results.some((x) => /^(FAIL|pageerror)/.test(x)) ? 1 : 0);
})().catch((e) => { console.error("CRASH", e); process.exit(2); });
