/* eslint-disable @typescript-eslint/no-require-imports -- plain Node script, run with `node` */
/**
 * Icon picker: categories, Korean/English word-bank search first, pasted emoji, and AI suggestions only as a
 * button when the bank has nothing. LOCAL Supabase + synthetic users only. The AI route's real answer needs
 * ANTHROPIC_API_KEY; here the UI flow uses an intercepted response, and the route itself is checked for 401/503.
 *
 *   APP=http://localhost:3129 SB_URL=http://127.0.0.1:54321 SB_SERVICE=<local service key> node e2e/icon-picker.cjs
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
  const [ws] = await rest("workspaces?select=id,created_by&name=eq.개인 노트(합성)");
  const [page] = await rest("pages", { method: "POST", body: { workspace_id: ws.id, kind: "doc", title: "아이콘 점검(합성)", icon: null, content: [], created_by: ws.created_by, updated_by: ws.created_by, position: 9 } });
  const b = await chromium.launch();
  let aiCalls = 0;
  try {
    await check("AI 추천 API: 로그인 없이 호출하면 401", async () => {
      const r = await fetch(`${APP}/api/icon-suggest`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ q: "고양이" }) });
      assert.equal(r.status, 401);
    });
    const p = await login(b, "minsu@example.test");
    await p.route("**/api/icon-suggest", async (route) => { aiCalls++; await route.fulfill({ json: { emojis: ["🐈", "🐾", "😺"] } }); });
    const openPicker = async () => {
      await p.goto(`${APP}/w/${ws.id}/p/${page.id}`); await p.waitForSelector(".bn-editor"); await p.waitForTimeout(800);
      await p.getByRole("button", { name: "아이콘 추가" }).click();
      await p.getByLabel("아이콘 검색").waitFor();
    };
    await openPicker();
    await check("분류 탭이 여러 개(문서·업무·기술·생활·학습·기호·게임) 있고 고르면 목록이 바뀜", async () => {
      const tabs = await p.getByRole("tab").allInnerTexts();
      assert.ok(tabs.length >= 6, tabs.join(","));
      const before = await p.locator('[aria-label="아이콘 검색"] ~ div button[aria-label]').first().getAttribute("aria-label");
      await p.getByRole("tab", { name: "생활" }).click();
      const after = await p.locator('[aria-label="아이콘 검색"] ~ div button[aria-label]').first().getAttribute("aria-label");
      assert.notEqual(before, after);
    });
    await check("한국어 검색(일정)은 사전에서 바로 찾고 AI는 부르지 않음", async () => {
      await p.getByLabel("아이콘 검색").fill("일정");
      await p.locator('button[aria-label="🗓️"]').first().waitFor({ timeout: 3000 });
      assert.equal(await p.getByRole("button", { name: /AI에게 추천받기/ }).count(), 0);
    });
    await check("영어 검색(budget)도 사전에서 찾고, 누르면 페이지 아이콘으로 저장", async () => {
      await p.getByLabel("아이콘 검색").fill("budget");
      await p.locator('button[aria-label="💰"]').first().click();
      await p.waitForTimeout(1500);
      const [row] = await rest(`pages?select=icon&id=eq.${page.id}`);
      assert.equal(row.icon, "💰");
    });
    await check("이모지를 붙여 넣으면 그 이모지를 쓸 수 있음", async () => {
      await p.locator("button", { hasText: "💰" }).first().click();
      await p.getByLabel("아이콘 검색").fill("🦄");
      await p.getByRole("button", { name: /이 이모지 사용/ }).click();
      await p.waitForTimeout(1500);
      const [row] = await rest(`pages?select=icon&id=eq.${page.id}`);
      assert.equal(row.icon, "🦄");
    });
    await check("사전에 없는 말이면 그때만 'AI에게 추천받기' 버튼 → 누르면 추천이 뜨고 고를 수 있음", async () => {
      await p.locator("button", { hasText: "🦄" }).first().click();
      await p.getByLabel("아이콘 검색").fill("고양이털");
      assert.equal(aiCalls, 0, "버튼 누르기 전엔 AI 호출 없음");
      await p.getByRole("button", { name: /AI에게 추천받기/ }).click();
      await p.getByLabel("AI 추천 아이콘").waitFor({ timeout: 5000 });
      assert.equal(aiCalls, 1);
      await p.getByLabel("AI 추천 아이콘").locator('button[aria-label="🐈"]').click();
      await p.waitForTimeout(1500);
      const [row] = await rest(`pages?select=icon&id=eq.${page.id}`);
      assert.equal(row.icon, "🐈");
    });
    await check("AI 추천 API: 로그인한 사용자 + 서버 키 없음(로컬)이면 503 안내", async () => {
      await p.unroute("**/api/icon-suggest");
      const r = await p.evaluate(async () => { const x = await fetch("/api/icon-suggest", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ q: "고양이" }) }); return [x.status, await x.json()]; });
      assert.equal(r[0], 503, JSON.stringify(r));
    });
    await check("AI가 안 되면(서버 설정 없음 등) 오류 문구만 보이고 창은 그대로", async () => {
      // the real local route (no API key here) answers 503
      await p.locator("button", { hasText: "🐈" }).first().click();
      await p.getByLabel("아이콘 검색").fill("가나다라마바");
      await p.getByRole("button", { name: /AI에게 추천받기/ }).click();
      await p.getByText("AI 추천을 쓸 수 없어요").waitFor({ timeout: 5000 });
      assert.ok(await p.getByLabel("아이콘 검색").isVisible());
    });
    await p.context().close();

    const { defaultBrowserType, ...iphone } = devices["iPhone 13"]; void defaultBrowserType;
    const m = await login(b, "minsu@example.test", iphone);
    await check("iPhone 13: 아이콘 창이 화면 안에 들어오고 검색해서 고를 수 있음", async () => {
      await m.goto(`${APP}/w/${ws.id}/p/${page.id}`); await m.waitForSelector(".bn-editor"); await m.waitForTimeout(800);
      await m.locator("button", { hasText: "🐈" }).first().tap();
      const input = m.getByLabel("아이콘 검색"); await input.waitFor();
      const box = await input.locator("..").boundingBox();
      assert.ok(box.x >= 0 && box.x + box.width <= 391, JSON.stringify(box));
      await input.fill("회의");
      await m.locator('button[aria-label="🗣️"]').first().tap();
      await m.waitForTimeout(1500);
      const [row] = await rest(`pages?select=icon&id=eq.${page.id}`);
      assert.equal(row.icon, "🗣️");
    });
    await m.context().close();

    const v = await login(b, "viewer@example.test");
    await check("뷰어: 아이콘을 바꿀 수 없음", async () => {
      await v.goto(`${APP}/w/${ws.id}/p/${page.id}`); await v.waitForSelector(".bn-editor"); await v.waitForTimeout(800);
      await v.locator("button", { hasText: "🗣️" }).first().click({ timeout: 3000 }).catch(() => {});
      assert.equal(await v.getByLabel("아이콘 검색").count(), 0);
    });
    await v.context().close();
  } finally {
    await b.close();
    await rest(`pages?id=eq.${page.id}`, { method: "DELETE" });
  }
  console.log(results.join("\n"));
  console.log(`\n${passed}/${results.filter((r) => /^(ok|FAIL)/.test(r)).length} passed`);
  process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
})();
