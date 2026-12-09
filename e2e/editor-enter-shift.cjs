/* eslint-disable @typescript-eslint/no-require-imports -- plain Node script, run with `node` */
/**
 * Editor keys: title Enter moves to the start of the body (not while an IME is composing), and holding Shift
 * with text selected shows the shortcuts the editor really binds. LOCAL Supabase + synthetic users only.
 *
 *   APP=http://localhost:3129 SB_URL=http://127.0.0.1:54321 SB_SERVICE=<local service key> node e2e/editor-enter-shift.cjs
 */
const { chromium, devices } = require("playwright");
const assert = require("node:assert/strict");

const APP = process.env.APP || "http://localhost:3129";
const SB = process.env.SB_URL || "http://127.0.0.1:54321";
const SERVICE = process.env.SB_SERVICE;
const PW = "Synthetic!2026";
if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(SB) || !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(APP)) throw new Error("refusing: local only");

let passed = 0;
const results = [];
async function check(name, fn) {
  try { await fn(); passed++; results.push(`ok   ${name}`); }
  catch (e) { results.push(`FAIL ${name}: ${String(e.message).split("\n").slice(0, 4).join(" / ").slice(0, 400)}`); }
}
async function rest(path, { method = "GET", body } = {}) {
  const r = await fetch(`${SB}/rest/v1/${path}`, {
    method, headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}`, "Content-Type": "application/json", Prefer: "return=representation" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const t = await r.text();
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
  await p.waitForURL(/\/w\/[0-9a-f-]{36}/, { timeout: 90000 });
  return p;
}

const para = (id, text) => ({ id, type: "paragraph", props: {}, content: [{ type: "text", text, styles: {} }], children: [] });
const table = { id: "t1", type: "table", props: {}, content: { type: "tableContent", columnWidths: [null, null], rows: [{ cells: [[{ type: "text", text: "가", styles: {} }], [{ type: "text", text: "나", styles: {} }]] }] }, children: [] };
const firstBlockText = (p) => p.locator(".bn-block-content").first().innerText();

(async () => {
  const [ws] = await rest("workspaces?select=id,created_by&name=eq.개인 노트(합성)");
  const mk = async (title, content) => (await rest("pages", { method: "POST", body: { workspace_id: ws.id, kind: "doc", title, content, created_by: ws.created_by, updated_by: ws.created_by, position: 9 } }))[0];
  const a = await mk("엔터 점검(합성)", [para("a1", "본문 첫 줄"), para("a2", "둘째 줄")]);
  const t = await mk("표 먼저(합성)", [table, para("b2", "표 아래")]);
  const b = await chromium.launch();
  try {
    const p = await login(b, "minsu@example.test");
    const open = async (id) => { await p.goto(`${APP}/w/${ws.id}/p/${id}`); await p.waitForSelector(".bn-editor"); await p.waitForTimeout(1200); };
    await open(a.id);
    await check("제목 Enter → 본문 첫 위치로 이동하고 거기서 입력 (제목엔 줄바꿈 없음)", async () => {
      const ti = p.locator("textarea.page-title");
      await ti.click(); await ti.press("End");
      await p.keyboard.type(" 수정");
      await p.keyboard.press("Enter");
      assert.equal(await ti.inputValue(), "엔터 점검(합성) 수정");
      await p.keyboard.type("앞에 ");
      assert.match(await firstBlockText(p), /^앞에 본문 첫 줄/);
    });
    await check("IME 조합 중 Enter(isComposing)는 제목에 머묾", async () => {
      const ti = p.locator("textarea.page-title"); await ti.click();
      assert.ok(await ti.evaluate((el) => { el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, isComposing: true })); return document.activeElement === el; }));
    });
    await check("IME keyCode 229 Enter도 제목에 머묾", async () => {
      const ti = p.locator("textarea.page-title"); await ti.click();
      assert.ok(await ti.evaluate((el) => { const ev = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }); Object.defineProperty(ev, "keyCode", { get: () => 229 }); el.dispatchEvent(ev); return document.activeElement === el; }));
    });
    await check("실제 한글 입력 후 Enter: 조합 확정 뒤 본문으로 이동", async () => {
      const ti = p.locator("textarea.page-title"); await ti.click(); await ti.press("End");
      await p.keyboard.insertText("가");
      await p.keyboard.press("Enter");
      assert.equal(await ti.inputValue(), "엔터 점검(합성) 수정가");
      assert.ok(await p.evaluate(() => !!document.activeElement?.closest(".bn-editor")), "본문에 포커스");
    });
    await check("본문이 표로 시작하면 위에 빈 줄을 만들고 이동 (표 보존)", async () => {
      await open(t.id);
      await p.locator("textarea.page-title").click();
      await p.keyboard.press("Enter");
      await p.keyboard.type("표 위 메모");
      const types = await p.evaluate(() => [...document.querySelectorAll(".bn-block-content")].map((e) => e.getAttribute("data-content-type")));
      assert.equal(types[0], "paragraph"); assert.equal(types[1], "table");
      assert.match(await firstBlockText(p), /표 위 메모/);
    });

    await open(a.id);
    const selectFirstWord = async () => {
      await p.locator(".bn-block-content").first().locator(".bn-inline-content").dblclick({ position: { x: 10, y: 8 } });
      await p.waitForSelector(".bn-formatting-toolbar", { timeout: 5000 });
    };
    await check("글자 선택 + Shift 길게 → 실제 단축키 안내 (Linux=Ctrl), 떼면 사라짐", async () => {
      await selectFirstWord();
      await p.keyboard.down("Shift"); await p.waitForTimeout(600);
      const txt = await p.locator(".shortcut-hints").innerText();
      await p.keyboard.up("Shift");
      assert.match(txt, /굵게[\s\S]*Ctrl[\s\S]*B/);
      assert.equal(await p.locator(".shortcut-hints").count(), 0);
    });
    await check("Shift+→ 선택 확장 중에는 안내가 뜨지 않음", async () => {
      await selectFirstWord();
      await p.keyboard.down("Shift"); await p.keyboard.press("ArrowRight"); await p.waitForTimeout(600);
      const n = await p.locator(".shortcut-hints").count();
      await p.keyboard.up("Shift");
      assert.equal(n, 0);
    });
    await check("안내한 키가 실제 적용: Ctrl+B 굵게 / Ctrl+Shift+S 취소선 / Ctrl+Alt+1 제목1", async () => {
      await selectFirstWord();
      await p.keyboard.press("Control+b");
      assert.ok(await p.locator(".bn-block-content").first().locator("strong").count() > 0, "굵게");
      await p.keyboard.press("Control+Shift+s");
      assert.ok(await p.locator(".bn-block-content").first().locator("s, del").count() > 0, "취소선");
      await p.keyboard.press("Control+Alt+1");
      assert.equal(await p.locator(".bn-block-content").first().getAttribute("data-content-type"), "heading");
    });
    await p.context().close();

    const v = await login(b, "viewer@example.test");
    await check("뷰어: 제목 Enter로 본문이 바뀌지 않음, 단축키 안내 없음", async () => {
      await v.goto(`${APP}/w/${ws.id}/p/${t.id}`); await v.waitForSelector(".bn-editor"); await v.waitForTimeout(1000);
      const n = await v.locator(".bn-block-content").count();
      await v.locator("textarea.page-title").click(); await v.keyboard.press("Enter");
      await v.waitForTimeout(400);
      assert.equal(await v.locator(".bn-block-content").count(), n);
      assert.equal(await v.locator(".shortcut-hints").count(), 0);
    });
    await v.context().close();

    const { defaultBrowserType, ...iphone } = devices["iPhone 13"]; void defaultBrowserType;
    const m = await login(b, "minsu@example.test", iphone);
    await check("iPhone 13: 제목에서 Enter(키보드 '다음') → 본문 첫 줄로", async () => {
      await m.goto(`${APP}/w/${ws.id}/p/${a.id}`); await m.waitForSelector(".bn-editor"); await m.waitForTimeout(1200);
      await m.locator("textarea.page-title").tap();
      await m.keyboard.press("Enter");
      await m.keyboard.type("폰 ");
      assert.match(await m.locator(".bn-block-content").first().innerText(), /^폰 /);
      assert.equal(await m.locator(".shortcut-hints").count(), 0);
    });
    await m.context().close();
  } finally {
    await b.close();
    await rest(`page_versions?page_id=in.(${a.id},${t.id})`, { method: "DELETE" });
    await rest(`pages?id=in.(${a.id},${t.id})`, { method: "DELETE" });
  }
  console.log(results.join("\n"));
  console.log(`\n${passed}/${results.filter((r) => /^(ok|FAIL)/.test(r)).length} passed`);
  process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
})();
