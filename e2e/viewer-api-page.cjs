/* eslint-disable @typescript-eslint/no-require-imports -- plain Node script, run with `node` */
/**
 * A page made through the API / MCP (`content` set, `ydoc` null) shows its saved text to a viewer
 * who opens it before any editor has, without writing anything: the page row (content, ydoc,
 * updated_at), versions and branches stay as they were, and the viewer sends no document update on
 * the realtime channel. Once an editor opens it, the viewer switches to the live document.
 * LOCAL Supabase + synthetic users only. Run e2e/reset-local.sh first.
 *   APP=http://localhost:3129 SB_URL=http://127.0.0.1:54321 SB_ANON=<local> SB_SERVICE=<local> node e2e/viewer-api-page.cjs
 */
const { chromium } = require("playwright");
const assert = require("node:assert/strict");

const APP = process.env.APP || "http://localhost:3129";
const SB = process.env.SB_URL || "http://127.0.0.1:54321";
const SERVICE = process.env.SB_SERVICE;
const PW = "Synthetic!2026";
if (!/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(SB) || !/^http:\/\/(127\.0\.0\.1|localhost)[:/]/.test(APP)) throw new Error("refusing: local only");

const results = [];
async function check(name, fn) {
  try { await fn(); results.push(`ok   ${name}`); }
  catch (e) { results.push(`FAIL ${name}: ${String(e.message).split("\n").slice(0, 12).join(" / ").slice(0, 1400)}`); }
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

/** Realtime frames a tab sends, as text (JSON frames as is, binary frames decoded as UTF-8). */
function watchSocket(p) {
  p.sent = [];
  p.on("websocket", (ws) => {
    if (!ws.url().includes("/realtime/")) return;
    ws.on("framesent", (f) => p.sent.push(typeof f.payload === "string" ? f.payload : Buffer.from(f.payload).toString("utf8")));
  });
}
/** The Yjs messages (update / sync-req / sync-res / awareness) among those frames, in either wire format. */
function yjsMessages(frames) {
  const out = [];
  for (const f of frames) {
    // Binary broadcast frames: header bytes, then topic, event name and JSON payload back to back.
    const m = f.match(/realtime:ydoc:[0-9a-f-]{36}(update|sync-req|sync-res|awareness)(\{.*)$/s);
    if (m) { out.push({ event: m[1], payload: JSON.parse(m[2]) }); continue; }
    try {
      const a = JSON.parse(f); // JSON frames: [join_ref, ref, topic, "broadcast", { event, payload }]
      if (Array.isArray(a) && String(a[2]).startsWith("realtime:ydoc:") && a[3] === "broadcast") out.push({ event: a[4].event, payload: a[4].payload });
    } catch { /* not JSON */ }
  }
  return out;
}
/** Messages that carry document content: every "update", and a "sync-res" with more than an empty diff. */
const docWrites = (frames) => yjsMessages(frames).filter((x) => x.event === "update" || (x.event === "sync-res" && Buffer.from(x.payload.u, "base64").length > 2));

async function login(b, email) {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => results.push(`pageerror ${e.message.slice(0, 160)}`));
  // Every write the tab makes to the database through the REST API.
  p.writes = [];
  p.on("request", (r) => { if (r.url().includes("/rest/v1/") && r.method() !== "GET" && r.method() !== "HEAD") p.writes.push(`${r.method()} ${r.url().replace(SB, "")}`); });
  watchSocket(p);
  await p.goto(`${APP}/login`);
  await p.fill("input[type=email]", email);
  await p.fill("input[type=password]", PW);
  await p.getByRole("button", { name: "로그인", exact: true }).click();
  await p.waitForURL(/\/w(\/|$|\?)/, { timeout: 90000 });
  return p;
}

const HEADING = "API로 만든 문서(합성)";
const BODY = "뷰어도 이 문장을 읽을 수 있어야 해요(합성)";
const ITEM = "목록 항목 하나(합성)";
const LIVE = "편집자가 덧붙인 문장(합성)";

(async () => {
  const ws = await rest("workspaces?select=id,name,created_by");
  const notes = ws.find((w) => w.name === "개인 노트(합성)");
  const content = [
    { id: "vapi1", type: "heading", props: { level: 2 }, content: [{ type: "text", text: HEADING, styles: {} }], children: [] },
    { id: "vapi2", type: "paragraph", props: {}, content: [{ type: "text", text: BODY, styles: { bold: true } }], children: [] },
    { id: "vapi3", type: "bulletListItem", props: {}, content: [{ type: "text", text: ITEM, styles: {} }], children: [] },
  ];
  const mk = async (title, c) => (await rest("pages", { method: "POST", body: { workspace_id: notes.id, kind: "doc", title, content: c, created_by: notes.created_by, updated_by: notes.created_by, position: 91 } }))[0];
  const page = await mk("API 페이지 뷰어(합성)", content);
  const empty = await mk("API 빈 페이지 뷰어(합성)", []);
  const row = async (id) => (await rest(`pages?id=eq.${id}&select=content,ydoc,updated_at,updated_by,title`))[0];
  const before = await row(page.id);
  assert.equal(before.ydoc, null);

  const b = await chromium.launch();
  const v = await login(b, "viewer@example.test");
  const body = () => v.locator(".bn-editor").first();

  await check("뷰어가 먼저 열어도 API로 만든 페이지 본문(제목·굵은 글씨·목록)이 보임", async () => {
    await v.goto(`${APP}/w/${notes.id}/p/${page.id}`);
    await v.locator(".bn-editor", { hasText: BODY }).waitFor({ timeout: 30000 });
    assert.equal(await v.locator(".bn-editor").count(), 1, "one editor on the page");
    const ed = body();
    await ed.locator('[data-content-type="heading"]', { hasText: HEADING }).waitFor();
    await ed.locator("strong", { hasText: BODY }).waitFor();
    await ed.locator('[data-content-type="bulletListItem"]', { hasText: ITEM }).waitFor();
    assert.equal(await ed.getAttribute("contenteditable"), "false");
  });
  await check("뷰어가 입력해도 바뀌지 않음", async () => {
    await body().locator("strong", { hasText: BODY }).click();
    await v.keyboard.type("뷰어 입력");
    await v.keyboard.press("Enter");
    assert.ok(!(await body().innerText()).includes("뷰어 입력"));
  });
  await check("아무것도 쓰지 않음: 페이지 행(content·ydoc·updated_at) 그대로, 버전·브랜치 없음, DB 쓰기 요청 없음", async () => {
    await v.waitForTimeout(3500); // past the editor's 1s save debounce and the provider's 0.9s sync window
    const after = await row(page.id);
    assert.deepEqual(after, before);
    assert.equal((await rest(`page_versions?page_id=eq.${page.id}&select=id`)).length, 0);
    assert.equal((await rest(`page_branches?page_id=eq.${page.id}&select=id`)).length, 0);
    assert.deepEqual(v.writes.filter((w) => /\/rest\/v1\/(pages|page_versions|page_branches)\b/.test(w)), []);
  });
  await check("실시간 채널에 문서 업데이트를 보내지 않음", async () => {
    assert.ok(yjsMessages(v.sent).some((x) => x.event === "sync-req"), "the viewer's Yjs messages are seen");
    assert.deepEqual(docWrites(v.sent), []);
  });
  await check("본문이 비어 있는 API 페이지는 그냥 빈 페이지 (쓰기 없음)", async () => {
    await v.goto(`${APP}/w/${notes.id}/p/${empty.id}`);
    await v.locator(".bn-editor").waitFor({ timeout: 30000 });
    await v.waitForTimeout(2000);
    assert.equal(await v.locator("[data-saved-content-view]").count(), 0);
    assert.equal((await body().innerText()).trim(), "");
    assert.equal((await row(empty.id)).ydoc, null);
  });

  await check("편집자가 열면 뷰어 화면이 실시간 문서로 바뀌고 이후 수정도 바로 보임", async () => {
    await v.goto(`${APP}/w/${notes.id}/p/${page.id}`);
    await v.locator("[data-saved-content-view] .bn-editor", { hasText: BODY }).waitFor({ timeout: 30000 });
    await v.waitForTimeout(1500); // the viewer's provider is subscribed before the editor arrives
    const m = await login(b, "minsu@example.test");
    await m.goto(`${APP}/w/${notes.id}/p/${page.id}`);
    const med = m.locator(".bn-editor", { hasText: BODY });
    await med.waitFor({ timeout: 30000 });
    await v.locator("[data-saved-content-view]").waitFor({ state: "detached", timeout: 15000 });
    await body().locator("strong", { hasText: BODY }).waitFor({ timeout: 10000 });
    await med.locator('[data-content-type="bulletListItem"]', { hasText: ITEM }).click();
    await m.keyboard.press("End");
    await m.keyboard.press("Enter");
    await m.keyboard.press("Backspace"); // out of the list
    await m.keyboard.type(LIVE);
    await body().locator("[data-content-type]", { hasText: LIVE }).waitFor({ timeout: 10000 });
    assert.equal(await v.locator(".bn-editor").count(), 1);
    // The editor's tab saved the page (seed + edit); the text exists once.
    let after;
    for (let i = 0; i < 30; i++) { after = await row(page.id); if (after.ydoc && JSON.stringify(after.content).includes(LIVE)) break; await m.waitForTimeout(300); }
    assert.ok(after.ydoc, "ydoc saved by the editor");
    const text = JSON.stringify(after.content);
    assert.equal(text.split(BODY).length - 1, 1);
    assert.ok(text.includes(LIVE));
    assert.ok(docWrites(m.sent).length > 0, "the editor's updates are seen (the check above can fail)");
    assert.deepEqual(docWrites(v.sent), [], "the viewer still sent no document updates");
    assert.deepEqual(v.writes.filter((w) => /\/rest\/v1\/(pages|page_versions|page_branches)\b/.test(w)), []);
  });

  await b.close();
  console.log(results.join("\n"));
  if (results.some((r) => !r.startsWith("ok"))) process.exit(1);
})().catch((e) => { console.error(e); console.log(results.join("\n")); process.exit(1); });
