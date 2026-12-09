/* eslint-disable @typescript-eslint/no-require-imports -- plain Node script, run with `node` */
/**
 * General-purpose UI: landing/new-workspace copy is not game-specific, new workspaces start with game tools
 * off, and "게임 개발용으로 시작" is an explicit owner opt-in. LOCAL Supabase + synthetic users only.
 *
 *   APP=http://localhost:3129 SB_URL=http://127.0.0.1:54321 SB_SERVICE=<local service key> node e2e/generic-ui.cjs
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


(async () => {
  const b = await chromium.launch();
  const made = [];
  try {
    const anon = await (await b.newContext()).newPage();
    await check("첫 화면·탭 제목이 게임 개발 전용 문구가 아님", async () => {
      await anon.goto(`${APP}/`);
      const t = await anon.locator("main, body").first().innerText();
      assert.match(t, /한 곳에서 정리하는 워크스페이스/);
      assert.doesNotMatch(t, /게임 개발팀을 위한/);
      assert.doesNotMatch(await anon.title(), /게임/);
    });
    await anon.context().close();

    const p = await login(b, "minsu@example.test");
    await check("새 워크스페이스: 기본 아이콘 📁, 게임 개발용 시작은 꺼져 있음, 문구는 범용", async () => {
      await p.goto(`${APP}/w?new=1`);
      await p.getByText("새 워크스페이스 만들기").waitFor({ timeout: 20000 });
      const form = await p.locator("form").innerText();
      assert.match(form, /게임 개발용으로 시작 \(선택\)/);
      assert.doesNotMatch(form, /픽셀 드래곤/);
      assert.equal(await p.locator("form input[type=checkbox]").isChecked(), false);
      assert.match(await p.locator("form button.ring-2").innerText(), /📁/);
    });
    await check("그냥 만들면 게임 도구 꺼짐(features {}), 템플릿엔 회의록·포스트모템이 '기본'으로 보임", async () => {
      await p.locator("form input").nth(0).fill("범용 점검(합성)");
      await p.getByRole("button", { name: "워크스페이스 만들기" }).click();
      await p.waitForURL(/\/w\/[0-9a-f-]{36}/, { timeout: 30000 });
      const [w] = await rest("workspaces?select=id,features,created_by&name=eq.범용 점검(합성)");
      made.push(w.id);
      assert.deepEqual(w.features, {});
      await p.getByRole("button", { name: "템플릿" }).first().click();
      const dlg = p.locator(".fixed").filter({ hasText: "빈 페이지" }).last();
      await dlg.waitFor();
      const t = await dlg.innerText();
      assert.match(t, /회의록/); assert.match(t, /포스트모템/);
      assert.doesNotMatch(t, /게임 개발/);
      await p.keyboard.press("Escape");
    });
    await check("게임 개발용으로 시작을 고르면 만든 사람(소유자)이 켠 것으로 저장되고 스튜디오 페이지가 생김", async () => {
      await p.goto(`${APP}/w?new=1`);
      await p.getByText("새 워크스페이스 만들기").waitFor({ timeout: 20000 });
      await p.locator("form input").nth(0).fill("게임 점검(합성)");
      await p.locator("form input[type=checkbox]").check();
      await p.getByRole("button", { name: "워크스페이스 만들기" }).click();
      await p.waitForURL(/\/p\/[0-9a-f-]{36}/, { timeout: 60000 });
      const [w] = await rest("workspaces?select=id,features&name=eq.게임 점검(합성)");
      made.push(w.id);
      assert.deepEqual(w.features, { game: true });
      const pages = await rest(`pages?select=id&workspace_id=eq.${w.id}`);
      assert.ok(pages.length > 3, `pages ${pages.length}`);
    });
    await p.context().close();

    const { defaultBrowserType, ...iphone } = devices["iPhone SE"]; void defaultBrowserType;
    const m = await login(b, "minsu@example.test", iphone);
    await check("iPhone SE: 새 워크스페이스 화면이 가로로 넘치지 않음", async () => {
      await m.goto(`${APP}/w?new=1`);
      await m.getByText("새 워크스페이스 만들기").waitFor({ timeout: 20000 });
      const w = await m.evaluate(() => ({ doc: document.documentElement.scrollWidth, vw: innerWidth }));
      assert.ok(w.doc <= w.vw, JSON.stringify(w));
    });
    await m.context().close();
  } finally {
    await b.close();
    for (const id of made) await rest(`workspaces?id=eq.${id}`, { method: "DELETE" });
  }
  console.log(results.join("\n"));
  console.log(`\n${passed}/${results.filter((r) => /^(ok|FAIL)/.test(r)).length} passed`);
  process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
})();
