/* eslint-disable @typescript-eslint/no-require-imports -- plain Node script, run with `node` */
/**
 * Game-dev tools (게임 붙이기, game blocks in /, game templates) are off by default and appear only after a
 * workspace owner turns them on in 설정; pages that already have a game keep it. LOCAL Supabase stack + synthetic users only (fixture: e2e/reset-local.sh + seed-phase1.sql
 * from feature/workspace-revamp).
 *
 *   APP=http://localhost:3129 SB_URL=http://127.0.0.1:54321 SB_SERVICE=<local service key> node e2e/game-attach-menu.cjs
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
async function openPage(p, ws, page) {
  await p.goto(`${APP}/w/${ws}/p/${page}`);
  await p.waitForSelector(".bn-editor", { timeout: 60000 });
  await p.waitForTimeout(600);
}
async function menuTexts(p) {
  await p.locator('button[aria-label="페이지 메뉴"]:visible').click();
  await p.waitForTimeout(200);
  const t = await p.locator(".absolute.top-full:visible").last().innerText();
  await p.keyboard.press("Escape"); await p.mouse.click(640, 700).catch(() => {});
  return t;
}

(async () => {
  assert.ok(SERVICE, "SB_SERVICE required");
  const ws = Object.fromEntries((await rest("workspaces?select=id,name")).map((w) => [w.name, w.id]));
  const pages = await rest("pages?select=id,title,workspace_id,game_id&title=in.(%22회의 메모(합성)%22,%22공유 회의(합성)%22)");
  const memo = pages.find((x) => x.title === "회의 메모(합성)");
  const shared = pages.find((x) => x.title === "공유 회의(합성)");
  // A synthetic game already linked to the shared page (models an existing link).
  const [game] = await rest("games", { method: "POST", body: { workspace_id: ws["Dot 공유(합성)"], name: "합성 게임" } });
  await rest(`pages?id=eq.${shared.id}`, { method: "PATCH", body: { game_id: game.id } });
  const before = await rest(`pages?select=id,game_id,content,updated_at&id=in.(${memo.id},${shared.id})&order=id`);

  const setGame = (wsName, on) => rest(`workspaces?id=eq.${ws[wsName]}`, { method: "PATCH", body: { features: on ? { game: true } : {} } });
  await setGame("개인 노트(합성)", false); await setGame("Dot 공유(합성)", false);
  async function slashTexts(p, q) {
    await p.locator(".bn-editor .bn-inline-content").last().click();
    await p.keyboard.press("End");
    await p.keyboard.press("Enter");
    await p.keyboard.type(`/${q}`);
    await p.waitForTimeout(500);
    const menu = p.locator(".bn-suggestion-menu");
    const t = (await menu.count()) ? await menu.first().innerText() : "";
    await p.keyboard.press("Escape");
    for (let k = 0; k < q.length + 2; k++) await p.keyboard.press("Backspace");
    await p.waitForTimeout(300);
    return t;
  }
  async function templateTexts(p) {
    await p.locator('button[aria-label="페이지 메뉴"]:visible').click();
    await p.getByRole("button", { name: /템플릿/ }).first().click();
    await p.waitForTimeout(400);
    const t = await p.locator("[role=dialog], .fixed").filter({ hasText: "빈 페이지" }).last().innerText();
    await p.keyboard.press("Escape"); await p.mouse.click(5, 5).catch(() => {});
    await p.waitForTimeout(200);
    return t;
  }

  const b = await chromium.launch();
  const minsu = await login(b, "minsu@example.test");

  await check("기본(꺼짐): 소유자에게도 페이지 메뉴에 게임 붙이기 없음", async () => {
    await openPage(minsu, ws["개인 노트(합성)"], memo.id);
    const t = await menuTexts(minsu);
    assert.match(t, /링크 복사/);
    assert.doesNotMatch(t, /게임 붙이기|게임 개발 도구/);
  });
  await check("기본(꺼짐): / 메뉴에 게임 블록 없음, 일반 블록은 그대로", async () => {
    const drop = await slashTexts(minsu, "드롭");
    assert.doesNotMatch(drop, /드롭 테이블/);
    const pg = await slashTexts(minsu, "하위");
    assert.match(pg, /새 하위 페이지/);
    const call = await slashTexts(minsu, "콜아웃");
    assert.match(call, /콜아웃/);
  });
  await check("기본(꺼짐): 템플릿에 게임 개발 템플릿 없음", async () => {
    const t = await templateTexts(minsu);
    assert.match(t, /빈 페이지/);
    assert.doesNotMatch(t, /게임 개발|GDD/);
  });
  await check("기존 링크 유지(꺼짐): 게임이 붙은 페이지는 편집자에게 게임 버튼·패널이 그대로", async () => {
    await openPage(minsu, ws["Dot 공유(합성)"], shared.id);
    assert.ok(await minsu.locator('button[title="게임"]').isVisible(), "게임 버튼");
    if (!(await minsu.locator("section", { hasText: "합성 게임" }).isVisible().catch(() => false))) await minsu.locator('button[title="게임"]').click();
    await minsu.locator("section", { hasText: "합성 게임" }).first().waitFor({ timeout: 10000 });
  });
  await check("편집자(민수, Dot 공유)는 설정에서 게임 도구를 켤 수 없음(체크박스 비활성)", async () => {
    await minsu.goto(`${APP}/w/${ws["Dot 공유(합성)"]}/settings`);
    const box = minsu.getByRole("checkbox", { name: "게임 개발 도구" });
    await box.waitFor({ timeout: 20000 });
    assert.equal(await box.isDisabled(), true);
    assert.equal(await box.isChecked(), false);
  });

  const { defaultBrowserType, ...iphone } = devices["iPhone 13"]; void defaultBrowserType;
  const dot = await login(b, "dot@example.test", iphone);
  await check("소유자(Dot, iPhone 13)가 설정에서 켬 → 저장되고 새로고침해도 켜짐", async () => {
    await dot.goto(`${APP}/w/${ws["Dot 공유(합성)"]}/settings`);
    const box = dot.getByRole("checkbox", { name: "게임 개발 도구" });
    await box.waitFor({ timeout: 20000 });
    assert.equal(await box.isChecked(), false);
    await box.tap();
    await dot.waitForFunction(() => !document.querySelector('input[aria-label="게임 개발 도구"]').disabled, null, { timeout: 10000 });
    const [row] = await rest(`workspaces?select=features&id=eq.${ws["Dot 공유(합성)"]}`);
    assert.deepEqual(row.features, { game: true });
    await dot.reload();
    await dot.getByRole("checkbox", { name: "게임 개발 도구" }).waitFor({ timeout: 20000 });
    assert.equal(await dot.getByRole("checkbox", { name: "게임 개발 도구" }).isChecked(), true);
  });
  await check("켠 워크스페이스: 편집자에게 게임 붙이기·게임 블록·게임 템플릿이 보임", async () => {
    await rest(`pages?id=eq.${shared.id}`, { method: "PATCH", body: { game_id: null } });
    await openPage(minsu, ws["Dot 공유(합성)"], shared.id);
    const t = await menuTexts(minsu);
    assert.match(t, /게임 개발 도구[\s\S]*게임 붙이기/);
    assert.match(await slashTexts(minsu, "드롭"), /드롭 테이블/);
    assert.match(await templateTexts(minsu), /게임 개발/);
    await rest(`pages?id=eq.${shared.id}`, { method: "PATCH", body: { game_id: game.id } });
  });
  await check("켠 워크스페이스: 게임 붙이기를 누르면 연결 창이 열림 (취소, 저장 없음)", async () => {
    await rest(`pages?id=eq.${shared.id}`, { method: "PATCH", body: { game_id: null } });
    await openPage(minsu, ws["Dot 공유(합성)"], shared.id);
    await minsu.locator('button[aria-label="페이지 메뉴"]:visible').click();
    await minsu.getByRole("button", { name: "게임 붙이기 (웹 빌드)" }).click({ timeout: 8000 });
    await minsu.getByText("이 페이지에 게임 붙이기").waitFor({ timeout: 5000 });
    await minsu.mouse.click(5, 5);
    await minsu.getByText("이 페이지에 게임 붙이기").waitFor({ state: "hidden", timeout: 5000 });
    await rest(`pages?id=eq.${shared.id}`, { method: "PATCH", body: { game_id: game.id } });
  });
  await check("다른 워크스페이스(개인 노트)는 여전히 꺼짐 — 설정은 워크스페이스별", async () => {
    await openPage(minsu, ws["개인 노트(합성)"], memo.id);
    assert.doesNotMatch(await menuTexts(minsu), /게임 붙이기/);
    assert.doesNotMatch(await slashTexts(minsu, "드롭"), /드롭 테이블/);
  });

  const viewer = await login(b, "viewer@example.test");
  await check("뷰어: 메뉴에 게임 붙이기 없음", async () => {
    await openPage(viewer, ws["개인 노트(합성)"], memo.id);
    assert.doesNotMatch(await menuTexts(viewer), /게임 붙이기/);
  });
  await check("소유자가 다시 끄면 메뉴에서 사라지고 기존 연결은 그대로", async () => {
    await dot.goto(`${APP}/w/${ws["Dot 공유(합성)"]}/settings`);
    const box = dot.getByRole("checkbox", { name: "게임 개발 도구" });
    await box.waitFor({ timeout: 20000 });
    await box.tap();
    await dot.waitForFunction(() => { const i = document.querySelector('input[aria-label="게임 개발 도구"]'); return !i.disabled && !i.checked; }, null, { timeout: 10000 });
    await openPage(dot, ws["Dot 공유(합성)"], shared.id);
    assert.ok(await dot.locator('button[title="게임"]').isVisible(), "기존 게임 버튼");
    await dot.locator('button[aria-label="페이지 메뉴"]:visible').tap();
    await dot.waitForTimeout(200);
    const t = await dot.locator(".absolute.top-full:visible").last().innerText();
    assert.doesNotMatch(t, /게임 붙이기/);
    const bx = await dot.locator(".absolute.top-full:visible").last().boundingBox();
    assert.ok(bx.x >= 0 && bx.x + bx.width <= 391, `메뉴가 화면 안: ${JSON.stringify(bx)}`);
  });
  await check("둘러보기만으로 문서 글·게임 연결이 바뀌지 않음", async () => {
    const now = await rest(`pages?select=id,game_id,content,updated_at&id=in.(${memo.id},${shared.id})&order=id`);
    const texts = (c) => (JSON.stringify(c).match(/"text":"[^"]*"/g) ?? []).join("|");
    for (const r of before) {
      const n = now.find((x) => x.id === r.id);
      assert.equal(n.game_id, r.game_id, "게임 연결 그대로");
      assert.equal(texts(n.content), texts(r.content), "본문 글 그대로");
    }
  });

  await b.close();
  console.log(results.join("\n"));
  console.log(`\n${passed}/${results.filter((r) => !r.startsWith("pageerror")).length} passed`);
  process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
})().catch((e) => { console.error(e); console.log(results.join("\n")); process.exit(1); });
