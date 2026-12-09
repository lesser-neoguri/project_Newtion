/* eslint-disable @typescript-eslint/no-require-imports -- plain Node script, run with `node` */
/**
 * PDF block: private bucket, side-by-side viewer, page jump, page citation, and no access for
 * non-members / anonymous / public URLs. LOCAL Supabase + synthetic users only. Run e2e/reset-local.sh first.
 *   APP=http://localhost:3129 SB_URL=http://127.0.0.1:54321 SB_ANON=<local> SB_SERVICE=<local> node e2e/pdf.cjs
 */
const { chromium } = require("playwright");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const assert = require("node:assert/strict");

const APP = process.env.APP || "http://localhost:3129";
const SB = process.env.SB_URL || "http://127.0.0.1:54321";
const SERVICE = process.env.SB_SERVICE;
const ANON = process.env.SB_ANON || SERVICE;
const PW = "Synthetic!2026";
if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(SB) || !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(APP)) throw new Error("refusing: local only");

const results = [];
async function check(name, fn) {
  try { await fn(); results.push(`ok   ${name}`); }
  catch (e) { results.push(`FAIL ${name}: ${String(e.message).split("\n").slice(0, 4).join(" / ").slice(0, 400)}`); }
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
const psql = (sql) => execFileSync("docker", ["exec", "supabase_db_sbstack", "psql", "-U", "postgres", "-qtAc", sql]).toString().trim();
async function token(email) {
  const r = await fetch(`${SB}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: ANON, "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PW }) });
  return (await r.json()).access_token;
}
const storage = (jwt, p, init = {}) => fetch(`${SB}/storage/v1/${p}`, { ...init, headers: { apikey: ANON, ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}), ...(init.headers || {}) } });
/** Test cleanup through the Storage API (direct table deletes are blocked). */
async function clearDocs(prefix) {
  const r = await storage(SERVICE, "object/list/docs", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prefix, limit: 1000 }) });
  const items = r.ok ? await r.json() : [];
  if (items.length) await storage(SERVICE, "object/docs", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prefixes: items.map((i) => `${prefix}/${i.name}`) }) });
}
async function login(b, email, viewport = { width: 1400, height: 900 }) {
  const ctx = await b.newContext({ viewport });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => results.push(`pageerror ${e.message.slice(0, 160)}`));
  await p.goto(`${APP}/login`);
  await p.fill("input[type=email]", email);
  await p.fill("input[type=password]", PW);
  await p.getByRole("button", { name: "로그인", exact: true }).click();
  await p.waitForURL(/\/w(\/|$|\?)/, { timeout: 90000 });
  return p;
}

/** Minimal valid PDF with `n` pages, each showing "Page k". */
function makePdf(n) {
  const objs = [];
  const kids = [];
  objs[1] = "<< /Type /Catalog /Pages 2 0 R >>";
  objs[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  for (let k = 1; k <= n; k++) {
    const pageId = 2 + k * 2, contentId = pageId + 1;
    const stream = `BT /F1 48 Tf 72 700 Td (Page ${k}) Tj ET`;
    objs[pageId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`;
    objs[contentId] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
    kids.push(`${pageId} 0 R`);
  }
  objs[2] = `<< /Type /Pages /Kids [${kids.join(" ")}] /Count ${n} >>`;
  let out = "%PDF-1.4\n";
  const offsets = [];
  for (let i = 1; i < objs.length; i++) { offsets[i] = out.length; out += `${i} 0 obj\n${objs[i]}\nendobj\n`; }
  const xref = out.length;
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n` + offsets.slice(1).map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("");
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, "latin1");
}

(async () => {
  const ws = await rest("workspaces?select=id,name,created_by");
  const notes = ws.find((w) => w.name === "개인 노트(합성)");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pdf-e2e-"));
  const file = path.join(dir, "design.pdf");
  fs.writeFileSync(file, makePdf(3));
  await clearDocs(notes.id);
  const pdfBlock = { id: "bpdf01", type: "pdf", props: { data: "" }, children: [] };
  const para = { id: "bpara1", type: "paragraph", props: {}, content: [{ type: "text", text: "PDF 아래 메모", styles: {} }], children: [] };
  const [page] = await rest("pages", { method: "POST", body: { workspace_id: notes.id, kind: "doc", title: "PDF 문서(합성)", content: [pdfBlock, para], created_by: notes.created_by, updated_by: notes.created_by, position: 70 } });

  const b = await chromium.launch();
  const m = await login(b, "minsu@example.test");
  let storedPath = "";

  await check("편집자: PDF 올리기 → 비공개 버킷에 '<워크스페이스>/…pdf'로 저장, 옆에 열림(3쪽)", async () => {
    await m.goto(`${APP}/w/${notes.id}/p/${page.id}`);
    await m.locator("[data-pdf-input]").waitFor({ state: "attached", timeout: 30000 });
    // Korean file name kept; passed as a buffer (Playwright drops files given by a non-ASCII path).
    await m.locator("[data-pdf-input]").setInputFiles({ name: "설계서(합성).pdf", mimeType: "application/pdf", buffer: fs.readFileSync(file) });
    await m.locator("[data-pdf-panel]").waitFor({ timeout: 30000 });
    await m.locator("[data-pdf-count]").waitFor({ timeout: 30000 });
    assert.equal(await m.locator("[data-pdf-count]").innerText(), "3");
    storedPath = psql("select name from storage.objects where bucket_id='docs' order by created_at desc limit 1");
    assert.match(storedPath, new RegExp(`^${notes.id}/[0-9a-f-]{36}\\.pdf$`));
    assert.equal(psql("select public from storage.buckets where id='docs'"), "f");
  });
  await check("나란히 보기: 데스크톱에서 문서 오른쪽에 PDF, 첫 쪽이 실제로 그려짐", async () => {
    const ed = await m.locator(".page-scroller").boundingBox();
    const panel = await m.locator("[data-pdf-panel]").boundingBox();
    assert.ok(panel.x >= ed.x + ed.width - 2, `panel ${panel.x} doc column right ${ed.x + ed.width}`);
    await m.waitForFunction(() => {
      const c = document.querySelector('[data-pdf-page="1"] canvas');
      if (!c || !c.width) return false;
      const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
      for (let i = 0; i < d.length; i += 4) if (d[i] < 128) return true; // some dark text pixel
      return false;
    }, null, { timeout: 20000 });
    assert.ok(await m.locator(".bn-editor", { hasText: "PDF 아래 메모" }).isVisible());
  });
  await check("쪽 이동 → 이 쪽 인용 → 본문에 '3쪽' 인용, 누르면 그 쪽으로 열림", async () => {
    const pg = m.getByLabel("쪽 번호");
    await pg.fill("3");
    await pg.press("Enter");
    await m.waitForFunction(() => document.querySelector('input[aria-label="쪽 번호"]')?.value === "3", null, { timeout: 5000 });
    await m.locator(".bn-editor", { hasText: "PDF 아래 메모" }).locator("p", { hasText: "PDF 아래 메모" }).click();
    await m.locator("[data-pdf-cite-btn]").click();
    const cite = m.locator('[data-pdf-cite="3"]');
    await cite.waitFor({ timeout: 10000 });
    assert.match(await cite.innerText(), /설계서\(합성\)\.pdf · 3쪽/);
    await m.getByTitle("PDF 닫기").click();
    await m.locator("[data-pdf-panel]").waitFor({ state: "detached" });
    await cite.locator("button").click();
    await m.locator("[data-pdf-count]").waitFor({ timeout: 30000 });
    await m.waitForFunction(() => document.querySelector('input[aria-label="쪽 번호"]')?.value === "3", null, { timeout: 10000 });
  });
  await check("저장된 블록에는 경로·이름만 (URL·파일 내용 없음)", async () => {
    let content = "";
    for (let i = 0; i < 20 && !content.includes('"cite\\":true'); i++) {
      await m.waitForTimeout(500);
      content = JSON.stringify((await rest(`pages?id=eq.${page.id}&select=content`))[0].content);
    }
    assert.ok(content.includes(storedPath), "path saved");
    assert.ok(!/token=|signedUrl|\/storage\/v1\//.test(content), "no URL stored");
  });

  const v = await login(b, "viewer@example.test");
  await check("뷰어(멤버): 열람 가능, 올리기·인용 버튼 없음", async () => {
    await v.goto(`${APP}/w/${notes.id}/p/${page.id}`);
    await v.locator("[data-pdf-open]").click({ timeout: 30000 });
    await v.locator("[data-pdf-count]").waitFor({ timeout: 30000 });
    assert.equal(await v.locator("[data-pdf-cite-btn]").count(), 0);
    assert.equal(await v.locator("[data-pdf-input]").count(), 0);
  });
  await check("뷰어: API로 올리기·삭제 거부", async () => {
    const jwt = await token("viewer@example.test");
    const up = await storage(jwt, `object/docs/${notes.id}/viewer.pdf`, { method: "POST", headers: { "Content-Type": "application/pdf" }, body: makePdf(1) });
    assert.ok(up.status >= 400, String(up.status));
    await storage(jwt, `object/docs/${storedPath}`, { method: "DELETE" });
    assert.equal(psql(`select count(*) from storage.objects where bucket_id='docs' and name='${storedPath}'`), "1");
  });
  await check("외부인·익명: 서명 URL 발급·직접 다운로드·공개 URL 모두 실패", async () => {
    const jwt = await token("outsider@example.test");
    for (const who of [jwt, null]) {
      const sign = await storage(who, `object/sign/docs/${storedPath}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expiresIn: 60 }) });
      assert.ok(sign.status >= 400, `sign ${sign.status}`);
      const get = await storage(who, `object/authenticated/docs/${storedPath}`);
      assert.ok(get.status >= 400, `get ${get.status}`);
    }
    const pub = await fetch(`${SB}/storage/v1/object/public/docs/${storedPath}`);
    assert.ok(pub.status >= 400, `public ${pub.status}`);
  });
  await check("외부인 화면: 페이지 자체를 열 수 없음", async () => {
    const o = await login(b, "outsider@example.test");
    await o.goto(`${APP}/w/${notes.id}/p/${page.id}`);
    await o.waitForTimeout(3000);
    assert.equal(await o.locator("[data-pdf-open]").count(), 0);
    assert.equal(await o.locator("[data-pdf-panel]").count(), 0);
  });
  await check("편집자라도 PDF가 아닌 파일·워크스페이스 밖 경로는 거부", async () => {
    const jwt = await token("minsu@example.test");
    const png = await storage(jwt, `object/docs/${notes.id}/fake.pdf`, { method: "POST", headers: { "Content-Type": "image/png" }, body: Buffer.from("x") });
    assert.ok(png.status >= 400, `png ${png.status}`);
    const odd = await storage(jwt, "object/docs/not-a-workspace/x.pdf", { method: "POST", headers: { "Content-Type": "application/pdf" }, body: makePdf(1) });
    assert.ok(odd.status >= 400, `odd ${odd.status}`);
  });
  await check("휴대폰(390px): 전체 화면 시트로 열리고 가로로 밀리지 않음", async () => {
    const ph = await login(b, "minsu@example.test", { width: 390, height: 844 });
    await ph.goto(`${APP}/w/${notes.id}/p/${page.id}`);
    await ph.locator("[data-pdf-open]").click({ timeout: 30000 });
    await ph.locator("[data-pdf-count]").waitFor({ timeout: 30000 });
    const box = await ph.locator("[data-pdf-panel]").boundingBox();
    assert.ok(box.width <= 390 && box.x === 0, JSON.stringify(box));
    assert.ok(await ph.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
  });

  await clearDocs(notes.id);
  fs.rmSync(dir, { recursive: true, force: true });
  await b.close();
  console.log(results.join("\n"));
  const ok = results.filter((x) => x.startsWith("ok")).length;
  console.log(`\n${ok}/${results.filter((x) => /^(ok|FAIL)/.test(x)).length} passed`);
  process.exit(results.some((x) => /^(FAIL|pageerror)/.test(x)) ? 1 : 0);
})().catch((e) => { console.error("CRASH", e); process.exit(2); });
