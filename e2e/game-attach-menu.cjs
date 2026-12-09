/* eslint-disable @typescript-eslint/no-require-imports -- plain Node script, run with `node` */
/**
 * "게임 붙이기" is not in the default page menu; workspace owners still have it; pages that already have a
 * game keep it. LOCAL Supabase stack + synthetic users only (fixture: e2e/reset-local.sh + seed-phase1.sql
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
const SHOTS = process.env.SHOTS || null;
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
const DEFAULT_PROPS = { textColor: "default", backgroundColor: "default", textAlignment: "left" };
const stripDefaults = (blocks) => JSON.parse(JSON.stringify(blocks), (k, v) => {
  if (k === "props" && v && typeof v === "object") {
    return Object.fromEntries(Object.entries(v).filter(([pk, pv]) => DEFAULT_PROPS[pk] !== pv));
  }
  return v;
});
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

  const b = await chromium.launch();
  const minsu = await login(b, "minsu@example.test");

  await check("소유자(민수, 개인 노트): 기본 항목 아래 '관리자 도구'에 게임 붙이기가 있음", async () => {
    await openPage(minsu, ws["개인 노트(합성)"], memo.id);
    const t = await menuTexts(minsu);
    assert.match(t, /링크 복사/);
    assert.match(t, /관리자 도구[\s\S]*게임 붙이기/);
    const lines = t.split("\n").map((s) => s.trim()).filter(Boolean);
    assert.ok(lines.indexOf("관리자 도구") > lines.findIndex((l) => l.includes("링크 복사")), "기본 항목 뒤에 따로 있음");
  });
  await check("소유자: 게임 붙이기를 누르면 연결 창이 열림 (취소, 저장 없음)", async () => {
    await minsu.locator('button[aria-label="페이지 메뉴"]:visible').click();
    await minsu.waitForTimeout(300);
    if (process.env.SHOTS) await minsu.screenshot({ path: `${process.env.SHOTS}/game-menu-owner.png` });
    await minsu.getByRole("button", { name: "게임 붙이기 (웹 빌드)" }).click({ timeout: 8000 });
    await minsu.getByText("이 페이지에 게임 붙이기").waitFor({ timeout: 5000 });
    await minsu.mouse.click(5, 5); // backdrop closes the dialog without linking anything
    await minsu.getByText("이 페이지에 게임 붙이기").waitFor({ state: "hidden", timeout: 5000 });
  });
  await check("편집자(민수, Dot 공유): 기본 메뉴에 게임 붙이기 없음", async () => {
    await rest(`pages?id=eq.${shared.id}`, { method: "PATCH", body: { game_id: null } });
    await openPage(minsu, ws["Dot 공유(합성)"], shared.id);
    const t = await menuTexts(minsu);
    assert.match(t, /링크 복사/);
    assert.doesNotMatch(t, /게임 붙이기|관리자 도구/);
    await rest(`pages?id=eq.${shared.id}`, { method: "PATCH", body: { game_id: game.id } });
  });
  await check("기존 링크 유지: 게임이 붙은 페이지는 편집자에게도 게임 버튼·패널이 그대로", async () => {
    await openPage(minsu, ws["Dot 공유(합성)"], shared.id);
    assert.ok(await minsu.locator('button[title="게임"]').isVisible(), "게임 버튼");
    if (!(await minsu.locator("section", { hasText: "합성 게임" }).isVisible().catch(() => false))) await minsu.locator('button[title="게임"]').click();
    await minsu.locator("section", { hasText: "합성 게임" }).first().waitFor({ timeout: 10000 });
    const t = await menuTexts(minsu);
    assert.doesNotMatch(t, /게임 붙이기/, "이미 붙은 페이지에는 새로 붙이기 메뉴 없음(기존 동작)");
  });

  const viewer = await login(b, "viewer@example.test");
  await check("뷰어: 메뉴에 게임 붙이기 없음", async () => {
    await openPage(viewer, ws["개인 노트(합성)"], memo.id);
    assert.doesNotMatch(await menuTexts(viewer), /게임 붙이기|관리자 도구/);
  });

  const { defaultBrowserType, ...iphone } = devices["iPhone 13"]; void defaultBrowserType;
  const dot = await login(b, "dot@example.test", iphone);
  await check("모바일(iPhone 13): 소유자 Dot에게는 관리자 도구로 보이고, 기존 게임 버튼도 보임", async () => {
    await openPage(dot, ws["Dot 공유(합성)"], shared.id);
    assert.ok(await dot.locator('button[title="게임"]').isVisible(), "게임 버튼");
    await rest(`pages?id=eq.${shared.id}`, { method: "PATCH", body: { game_id: null } });
    await dot.reload(); await dot.waitForSelector(".bn-editor"); await dot.waitForTimeout(600);
    await dot.locator('button[aria-label="페이지 메뉴"]:visible').tap();
    await dot.waitForTimeout(200);
    const t = await dot.locator(".absolute.top-full:visible").last().innerText();
    assert.match(t, /관리자 도구[\s\S]*게임 붙이기/);
    const box = await dot.locator(".absolute.top-full:visible").last().boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 390 + 1, `메뉴가 화면 안: ${JSON.stringify(box)}`);
    if (SHOTS) await dot.screenshot({ path: `${SHOTS}/game-menu-mobile.png` });
    await rest(`pages?id=eq.${shared.id}`, { method: "PATCH", body: { game_id: game.id } });
  });
  await check("메뉴를 열어 보는 것만으로 문서·게임 연결이 바뀌지 않음", async () => {
    const now = await rest(`pages?select=id,game_id,content,updated_at&id=in.(${memo.id},${shared.id})&order=id`);
    for (const r of before) {
      const n = now.find((x) => x.id === r.id);
      assert.equal(n.game_id, r.game_id, "게임 연결 그대로");
      // The editor fills in default block props when a page is opened (existing behaviour, unrelated to the menu).
      assert.equal(JSON.stringify(stripDefaults(n.content)), JSON.stringify(stripDefaults(r.content)), "본문 그대로");
    }
  });

  await b.close();
  console.log(results.join("\n"));
  console.log(`\n${passed}/${results.filter((r) => !r.startsWith("pageerror")).length} passed`);
  process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
})().catch((e) => { console.error(e); console.log(results.join("\n")); process.exit(1); });
