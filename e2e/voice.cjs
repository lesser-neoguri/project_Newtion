/* eslint-disable @typescript-eslint/no-require-imports -- plain Node script, run with `node` */
/**
 * Private voice notes: only the recorder can play them. Other members, the workspace owner,
 * outsiders and anonymous callers get nothing (no signed URL, no download, no public URL).
 * LOCAL Supabase + synthetic users only; Chromium's fake microphone. Run e2e/reset-local.sh first.
 *   APP=http://localhost:3129 SB_URL=http://127.0.0.1:54321 SB_ANON=<local> SB_SERVICE=<local> node e2e/voice.cjs
 */
const { chromium } = require("playwright");
const { execFileSync } = require("node:child_process");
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
const psql = (sql) => execFileSync("docker", ["exec", "supabase_db_sbstack", "psql", "-U", "postgres", "-qtAc", sql]).toString().trim();
async function token(email) {
  const r = await fetch(`${SB}/auth/v1/token?grant_type=password`, { method: "POST", headers: { apikey: ANON, "Content-Type": "application/json" }, body: JSON.stringify({ email, password: PW }) });
  return (await r.json()).access_token;
}
const storage = (jwt, p, init = {}) => fetch(`${SB}/storage/v1/${p}`, { ...init, headers: { apikey: ANON, ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}), ...(init.headers || {}) } });
async function clearVoice(prefix) {
  const r = await storage(SERVICE, "object/list/voice", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prefix, limit: 1000 }) });
  const items = r.ok ? await r.json() : [];
  if (items.length) await storage(SERVICE, "object/voice", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ prefixes: items.map((i) => `${prefix}/${i.name}`) }) });
}
async function login(b, email) {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, permissions: ["microphone"] });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => results.push(`pageerror ${e.message.slice(0, 160)}`));
  p.signs = [];
  p.on("request", (r) => { if (r.url().includes("/object/sign/voice")) p.signs.push(r.url()); });
  await p.goto(`${APP}/login`);
  await p.fill("input[type=email]", email);
  await p.fill("input[type=password]", PW);
  await p.getByRole("button", { name: "로그인", exact: true }).click();
  await p.waitForURL(/\/w(\/|$|\?)/, { timeout: 90000 });
  return p;
}
/** 0.5 s of silence as a WAV file. */
function wav() {
  const rate = 8000, n = rate / 2, buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write("WAVE", 8); buf.write("fmt ", 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write("data", 36); buf.writeUInt32LE(n * 2, 40);
  return buf;
}
const playable = (p) => p.waitForFunction(() => { const a = document.querySelector("[data-voice-audio]"); return a && a.readyState >= 1 && a.duration > 0; }, null, { timeout: 20000 });

(async () => {
  const ws = await rest("workspaces?select=id,name,created_by");
  const notes = ws.find((w) => w.name === "개인 노트(합성)");
  const shared = ws.find((w) => w.name === "Dot 공유(합성)");
  const users = await rest("profiles?select=id,email");
  const uid = (e) => users.find((u) => u.email === e).id;
  const minsuId = uid("minsu@example.test"), dotId = uid("dot@example.test");
  await clearVoice(minsuId); await clearVoice(dotId);
  const voiceBlock = (id) => ({ id, type: "voice", props: { data: "" }, children: [] });
  const mk = async (w, title, content) => (await rest("pages", { method: "POST", body: { workspace_id: w.id, kind: "doc", title, content, created_by: w.created_by, updated_by: w.created_by, position: 80 } }))[0];
  const notesPage = await mk(notes, "음성 메모(합성)", [voiceBlock("bvoice1"), voiceBlock("bvoice2")]);
  const sharedPage = await mk(shared, "공유 음성(합성)", [voiceBlock("bvoice3")]);

  const b = await chromium.launch({ args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
  const m = await login(b, "minsu@example.test");
  let notePath = "", sharedPath = "";

  await check("녹음 → 내 폴더('<내 id>/…')의 비공개 버킷에 저장, 바로 재생 가능", async () => {
    await m.goto(`${APP}/w/${notes.id}/p/${notesPage.id}`);
    await m.locator("[data-voice-record]").first().waitFor({ timeout: 30000 });
    // no wait on purpose: a fresh page used to float the text toolbar over this button
    await m.locator("[data-voice-record]").first().click();
    await m.locator("[data-voice-stop]").waitFor();
    await m.waitForTimeout(2200);
    await m.locator("[data-voice-stop]").click();
    await playable(m);
    notePath = psql(`select name from storage.objects where bucket_id='voice' order by created_at desc limit 1`);
    assert.match(notePath, new RegExp(`^${minsuId}/[0-9a-f-]{36}\\.(webm|ogg|m4a)$`));
    assert.equal(psql("select public from storage.buckets where id='voice'"), "f");
  });
  await check("파일 올리기(wav)도 같은 규칙", async () => {
    await m.locator("[data-voice-input]").last().setInputFiles({ name: "memo.wav", mimeType: "audio/wav", buffer: wav() });
    await m.waitForFunction(() => document.querySelectorAll("[data-voice-audio]").length === 2, null, { timeout: 20000 });
    assert.equal(psql(`select count(*) from storage.objects where bucket_id='voice' and name like '${minsuId}/%.wav'`), "1");
    let content = "";
    for (let i = 0; i < 30; i++) {
      content = JSON.stringify((await rest(`pages?id=eq.${notesPage.id}&select=content`))[0].content);
      if (content.includes(notePath) && content.includes(".wav")) return;
      await m.waitForTimeout(500);
    }
    throw new Error("blocks not saved: " + content.slice(0, 300));
  });
  await check("공유 워크스페이스 페이지에도 녹음 (워크스페이스 주인은 dot)", async () => {
    await m.goto(`${APP}/w/${shared.id}/p/${sharedPage.id}`);
    await m.locator("[data-voice-record]").waitFor({ timeout: 30000 });
    await m.locator("[data-voice-record]").click();
    await m.waitForTimeout(1500);
    await m.locator("[data-voice-stop]").click();
    await playable(m);
    sharedPath = psql(`select name from storage.objects where bucket_id='voice' order by created_at desc limit 1`);
    assert.ok(sharedPath.startsWith(`${minsuId}/`));
    // block saved (so other people would see it)
    for (let i = 0; i < 20; i++) {
      if (JSON.stringify((await rest(`pages?id=eq.${sharedPage.id}&select=content`))[0].content).includes(sharedPath)) return;
      await m.waitForTimeout(500);
    }
    throw new Error("block not saved");
  });

  const v = await login(b, "viewer@example.test");
  await check("같은 워크스페이스 뷰어: 잠금 표시만, 재생기 없음, 서명 URL 요청도 안 함", async () => {
    await v.goto(`${APP}/w/${notes.id}/p/${notesPage.id}`);
    await v.locator("[data-voice-locked]").first().waitFor({ timeout: 30000 });
    assert.equal(await v.locator("[data-voice-locked]").count(), 2);
    assert.match(await v.locator("[data-voice-locked]").first().innerText(), /비공개 음성/);
    assert.equal(await v.locator("[data-voice-audio]").count(), 0);
    await v.waitForTimeout(1000);
    assert.equal(v.signs.length, 0);
  });
  const d = await login(b, "dot@example.test");
  await check("워크스페이스 주인(dot)도 남의 음성은 못 들음 (화면)", async () => {
    await d.goto(`${APP}/w/${shared.id}/p/${sharedPage.id}`);
    await d.locator("[data-voice-locked]").waitFor({ timeout: 30000 });
    assert.equal(await d.locator("[data-voice-audio]").count(), 0);
  });
  await check("dot·뷰어·외부인·익명: 서명 URL·다운로드·공개 URL 모두 실패", async () => {
    for (const who of [await token("dot@example.test"), await token("viewer@example.test"), await token("outsider@example.test"), null]) {
      for (const p of [notePath, sharedPath]) {
        const sign = await storage(who, `object/sign/voice/${p}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ expiresIn: 60 }) });
        assert.ok(sign.status >= 400, `sign ${sign.status}`);
        const get = await storage(who, `object/authenticated/voice/${p}`);
        assert.ok(get.status >= 400, `get ${get.status}`);
      }
    }
    const pub = await fetch(`${SB}/storage/v1/object/public/voice/${notePath}`);
    assert.ok(pub.status >= 400, `public ${pub.status}`);
  });
  await check("dot이 민수 폴더에 올리거나 민수 녹음을 지우려 해도 실패", async () => {
    const jwt = await token("dot@example.test");
    const up = await storage(jwt, `object/voice/${minsuId}/forged.wav`, { method: "POST", headers: { "Content-Type": "audio/wav" }, body: wav() });
    assert.ok(up.status >= 400, `upload ${up.status}`);
    await storage(jwt, `object/voice/${sharedPath}`, { method: "DELETE" });
    assert.equal(psql(`select count(*) from storage.objects where bucket_id='voice' and name='${sharedPath}'`), "1");
  });
  await check("본인이라도 오디오가 아닌 파일은 거부", async () => {
    const jwt = await token("minsu@example.test");
    const bad = await storage(jwt, `object/voice/${minsuId}/x.webm`, { method: "POST", headers: { "Content-Type": "video/mp4" }, body: Buffer.from("x") });
    assert.ok(bad.status >= 400, `bad ${bad.status}`);
  });
  await check("본인: 새로 열어도 다시 재생 가능", async () => {
    await m.goto(`${APP}/w/${notes.id}/p/${notesPage.id}`);
    await playable(m);
  });

  await clearVoice(minsuId); await clearVoice(dotId);
  await b.close();
  console.log(results.join("\n"));
  const ok = results.filter((x) => x.startsWith("ok")).length;
  console.log(`\n${ok}/${results.filter((x) => /^(ok|FAIL)/.test(x)).length} passed`);
  process.exit(results.some((x) => /^(FAIL|pageerror)/.test(x)) ? 1 : 0);
})().catch((e) => { console.error("CRASH", e); process.exit(2); });
