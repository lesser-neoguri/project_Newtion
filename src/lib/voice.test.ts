import { test } from "node:test";
import assert from "node:assert/strict";
import { baseMime, checkAudio, formatSeconds, voicePath } from "./voice.ts";

test("mime and path", () => {
  assert.equal(baseMime("audio/webm;codecs=opus"), "audio/webm");
  assert.equal(baseMime("", "memo.m4a"), "audio/mp4");
  assert.equal(baseMime("audio/m4a"), "audio/x-m4a");
  assert.equal(voicePath("u1", "x", "audio/mp4"), "u1/x.m4a");
  assert.equal(voicePath("u1", "x", "audio/webm"), "u1/x.webm");
});
test("only audio up to 25MB", () => {
  assert.equal(checkAudio({ type: "audio/mpeg", name: "a.mp3", size: 10 }), null);
  assert.match(checkAudio({ type: "video/mp4", name: "a.mp4", size: 10 })!, /녹음 파일/);
  assert.match(checkAudio({ type: "audio/wav", name: "a.wav", size: 26 * 1024 * 1024 })!, /25MB/);
  assert.equal(formatSeconds(75.4), "1:15");
});
