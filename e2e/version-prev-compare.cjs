/* eslint-disable @typescript-eslint/no-require-imports -- plain Node script, run with `node` */
/**
 * Version map: each saved version can be compared with the version right before it (sentence- and block-level
 * changes), on desktop and on a phone; viewers can look but not restore; outsiders can't read versions at all.
 * LOCAL Supabase stack + synthetic users only (fixture: e2e/reset-local.sh).
 *
 *   APP=http://localhost:3129 SB_URL=http://127.0.0.1:54321 SB_ANON=<local anon key> SB_SERVICE=<local service key> node e2e/version-prev-compare.cjs
 */
const { chromium, devices } = require("playwright");
const assert = require("node:assert/strict");

const APP = process.env.APP || "http://localhost:3129";
const SB = process.env.SB_URL || "http://127.0.0.1:54321";
const SERVICE = process.env.SB_SERVICE;
const ANON = process.env.SB_ANON;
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
const para = (id, text) => ({ id, type: "paragraph", props: {}, content: [{ type: "text", text, styles: {} }], children: [] });
async function openMap(p) {
  await p.locator('button[aria-label="페이지 메뉴"]:visible').click();
  await p.getByRole("button", { name: "버전 맵" }).click();
  await p.waitForSelector("text=합성 v1", { timeout: 20000 });
}
async function pick(p, label) {
  await p.locator("aside button", { hasText: label }).first().click();
  await p.waitForTimeout(300);
}
const preview = (p) => p.locator("div.pb-24", { has: p.getByText("버전", { exact: false }) }).filter({ hasText: "닫기" }).last();
const pageText = (blocks) => JSON.stringify(blocks).match(/"text":"[^"]*"/g)?.join("|") ?? "";

(async () => {
  const [ws] = await rest("workspaces?select=id,created_by&name=eq.개인 노트(합성)");
  const owner = ws.created_by;
  const current = [para("b1", "첫 문장을 고쳤습니다. 둘째 문장은 그대로."), para("b3", "새로 넣은 셋째 블록."), para("b9", "지금 문서에만 있는 문장(합성).")];
  const [page] = await rest("pages", { method: "POST", body: { workspace_id: ws.id, kind: "doc", title: "버전 비교 점검(합성)", content: current, created_by: owner, updated_by: owner, position: 9 } });
  const ver = (n, title, content, created_at, parent_id = null) => ({
    page_id: page.id, workspace_id: ws.id, title, content, source: "manual", label: `합성 v${n}`,
    edited_by: owner, edited_at: created_at, saved_by: owner, created_at, parent_id,
  });
  const [v1] = await rest("page_versions", { method: "POST", body: ver(1, "버전 비교 초안(합성)", [para("b1", "첫 문장입니다. 둘째 문장은 그대로."), para("b2", "둘째 블록은 나중에 지워요.")], "2026-12-01T01:00:00Z") });
  // v2 has no recorded parent: the previous one is found by time on the same line (main).
  const [v2] = await rest("page_versions", { method: "POST", body: ver(2, "버전 비교 점검(합성)", [para("b1", "첫 문장을 고쳤습니다. 둘째 문장은 그대로."), para("b2", "둘째 블록은 나중에 지워요."), para("b3", "새로 넣은 셋째 블록.")], "2026-12-01T02:00:00Z") });
  const [v3] = await rest("page_versions", { method: "POST", body: ver(3, "버전 비교 점검(합성)", [para("b1", "첫 문장을 고쳤습니다. 둘째 문장은 그대로."), para("b3", "새로 넣은 셋째 블록.")], "2026-12-01T03:00:00Z", v2.id) });
  const before = pageText(current);

  const b = await chromium.launch();
  try {
    const p = await login(b, "minsu@example.test");
    await openPage(p, ws.id, page.id);

    await check("데스크톱: 버전을 고르면 '직전 버전과 비교'가 보이고 그 버전에서 바뀐 문장·블록만 보여 줌", async () => {
      await openMap(p);
      await pick(p, "합성 v2");
      await p.getByRole("button", { name: "직전 버전과 비교" }).click();
      const box = preview(p);
      await box.getByText(/직전 버전\(.*\)과 비교/).waitFor({ timeout: 15000 });
      const t = await box.innerText();
      if (SHOTS) await p.screenshot({ path: `${SHOTS}/vp-desktop-v2.png` });
      assert.match(t, /직전 버전/); assert.match(t, /이 버전/);
      assert.match(t, /새로 넣은 셋째 블록/, "added block");
      assert.match(t, /고쳤습니다|입니다/, "changed sentence");
      assert.doesNotMatch(t, /지금 문서에만 있는 문장/, "must compare with the previous version, not the current page");
      assert.match(t, /제목:[\s\S]*버전 비교 초안\(합성\)[\s\S]*버전 비교 점검\(합성\)/, "title change shown");
      results.push(`info v2 preview: ${t.replace(/\s+/g, " ").slice(0, 400)}`);
    });

    await check("데스크톱: 기록된 직전 버전(parent)과 비교 — 지운 블록이 보임", async () => {
      await p.getByRole("button", { name: "닫기" }).last().click().catch(() => {});
      if (!(await p.locator("aside button", { hasText: "합성 v3" }).first().isVisible())) await openMap(p);
      await pick(p, "합성 v3");
      await p.getByRole("button", { name: "직전 버전과 비교" }).click();
      const box = preview(p);
      await box.getByText(/직전 버전\(.*\)과 비교/).waitFor({ timeout: 15000 });
      const t = await box.innerText();
      assert.match(t, /둘째 블록은 나중에 지워요/, "removed block shown");
      assert.doesNotMatch(t, /지금 문서에만 있는 문장/);
      assert.doesNotMatch(t, /제목:/, "same title, no title line");
    });

    await check("데스크톱: 첫 버전은 비교할 직전 버전이 없다고 안내", async () => {
      if (!(await p.locator("aside button", { hasText: "합성 v1" }).first().isVisible())) await openMap(p);
      await pick(p, "합성 v1");
      await p.getByText("첫 버전이라 직전 버전이 없어요").waitFor({ timeout: 5000 });
      assert.equal(await p.getByRole("button", { name: "직전 버전과 비교" }).count(), 0);
    });

    await check("기존 '지금 문서와 비교'는 그대로 현재 문서와 비교", async () => {
      await pick(p, "합성 v3");
      await p.getByRole("button", { name: "지금 문서와 비교" }).click();
      const box = preview(p);
      await box.getByText("현재", { exact: true }).first().waitFor({ timeout: 15000 });
      const t = await box.innerText();
      assert.match(t, /지금 문서에만 있는 문장/);
      assert.doesNotMatch(t, /직전 버전\(/);
      await p.getByRole("button", { name: "닫기" }).last().click();
    });

    await check("비교를 여러 번 열어도 문서·버전 기록이 바뀌지 않음", async () => {
      await p.waitForTimeout(2500);
      const [now] = await rest(`pages?select=content,title&id=eq.${page.id}`);
      assert.equal(pageText(now.content), before);
      assert.equal(now.title, "버전 비교 점검(합성)");
      const vs = await rest(`page_versions?select=id,source,label,saved_by&page_id=eq.${page.id}`);
      results.push(`info versions: ${JSON.stringify(vs.map((x) => [x.source, x.label]))}`);
      assert.equal(vs.filter((x) => x.source !== "auto").length, 3, "no new manual/restore versions created by viewing");
    });
    await p.context().close();

    const v = await login(b, "viewer@example.test");
    await openPage(v, ws.id, page.id);
    await check("보기 권한: 직전 버전과 비교는 보이고 복원·브랜치 버튼은 없음", async () => {
      await openMap(v);
      await pick(v, "합성 v2");
      assert.equal(await v.getByRole("button", { name: /메인에 복원|브랜치 만들어/ }).count(), 0);
      await v.getByRole("button", { name: "직전 버전과 비교" }).click();
      const box = preview(v);
      await box.getByText(/직전 버전\(.*\)과 비교/).waitFor({ timeout: 15000 });
      assert.match(await box.innerText(), /새로 넣은 셋째 블록/);
      assert.equal(await v.getByRole("button", { name: "이 버전으로 복원" }).count(), 0);
    });
    await v.context().close();

    await check("외부인: 이 페이지의 버전을 읽을 수 없음(RLS)", async () => {
      const tok = await (await fetch(`${SB}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: ANON, "Content-Type": "application/json" }, body: JSON.stringify({ email: "outsider@example.test", password: PW }) })).json();
      assert.ok(tok.access_token, "outsider login");
      const r = await fetch(`${SB}/rest/v1/page_versions?select=id,content&id=in.(${v1.id},${v2.id},${v3.id})`, { headers: { apikey: ANON, Authorization: `Bearer ${tok.access_token}` } });
      assert.deepEqual(await r.json(), []);
    });

    const m = await login(b, "minsu@example.test", { ...devices["iPhone 13"] });
    await openPage(m, ws.id, page.id);
    await check("iPhone 13: 버전 맵에서 직전 버전과 비교 → 맵이 닫히고 비교가 화면 안에 보임", async () => {
      await openMap(m);
      await pick(m, "합성 v2");
      const btn = m.getByRole("button", { name: "직전 버전과 비교" });
      const bb = await btn.boundingBox();
      assert.ok(bb && bb.x >= 0 && bb.x + bb.width <= 390, `button in view ${JSON.stringify(bb)}`);
      await btn.click();
      const box = preview(m);
      await box.getByText(/직전 버전\(.*\)과 비교/).waitFor({ timeout: 15000 });
      assert.equal(await m.locator("aside button", { hasText: "합성 v1" }).count(), 0, "map closed");
      const w = await m.evaluate(() => ({ doc: document.documentElement.scrollWidth, vw: innerWidth }));
      assert.ok(w.doc <= w.vw, JSON.stringify(w));
      if (SHOTS) await m.screenshot({ path: `${SHOTS}/vp-iphone-v2.png` });
      await m.getByRole("button", { name: "닫기" }).last().click();
      await m.waitForSelector(".bn-editor:visible", { timeout: 10000 });
    });
    await m.context().close();
  } finally {
    await b.close();
    await rest(`page_versions?page_id=eq.${page.id}`, { method: "DELETE" });
    await rest(`pages?id=eq.${page.id}`, { method: "DELETE" });
  }
  console.log(results.join("\n"));
  console.log(`\n${passed}/${results.filter((r) => /^(ok|FAIL)/.test(r)).length} passed`);
  process.exit(results.some((r) => r.startsWith("FAIL")) ? 1 : 0);
})();
