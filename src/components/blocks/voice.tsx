"use client";

import { useEffect, useRef, useState } from "react";
import { Lock, Mic, Square, Trash2, Upload } from "lucide-react";
import { useWorkspace } from "@/components/workspace-context";
import { baseMime, checkAudio, formatSeconds, voicePath, VOICE_DEFAULT, VOICE_MAX_SECONDS, VOICE_TYPES, type VoiceData } from "@/lib/voice";
import { Shell, useBlockData, type AnyBlock, type AnyEditor } from "./common";

/**
 * Private voice note. The recording lives in the "voice" bucket under the recorder's own folder;
 * Storage gives a signed URL to that person only. Everyone else (other members, the workspace
 * owner, anyone the page is shared with) sees a locked placeholder; nothing is fetched for them.
 */
export function VoiceView({ block, editor }: { block: AnyBlock; editor: AnyEditor }) {
  const [data, set, editable] = useBlockData<VoiceData>(block, editor, VOICE_DEFAULT);
  const { sb, me, members } = useWorkspace();
  const mine = !!data.path && data.owner === me.id;
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [rec, setRec] = useState<{ started: number; stop: () => void } | null>(null);
  const [now, setNow] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  // Signed URL for the owner only, refreshed when the path changes (5 minutes is enough to start playback).
  useEffect(() => {
    if (!mine) { setUrl(null); return; }
    let alive = true;
    void sb.storage.from("voice").createSignedUrl(data.path, 300).then(({ data: d, error: e }) => {
      if (!alive) return;
      if (e || !d?.signedUrl) setError("녹음을 불러오지 못했어요.");
      else setUrl(d.signedUrl);
    });
    return () => { alive = false; };
  }, [mine, data.path, sb]);

  useEffect(() => {
    if (!rec) return;
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, [rec]);

  const save = async (blob: Blob, name: string, seconds: number) => {
    const mime = baseMime(blob.type, name);
    const bad = checkAudio({ type: mime, name, size: blob.size });
    if (bad) return setError(bad);
    setBusy(true);
    setError(null);
    const path = voicePath(me.id, crypto.randomUUID(), mime);
    const { error: e } = await sb.storage.from("voice").upload(path, blob, { contentType: mime });
    setBusy(false);
    if (e) return setError(`저장하지 못했어요: ${e.message}`);
    set({ path, owner: me.id, name: name.slice(0, 120), size: blob.size, seconds: Math.round(seconds), mime });
  };

  const start = async () => {
    setError(null);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      return setError("마이크를 쓸 수 없어요. 브라우저에서 마이크 권한을 허용해 주세요.");
    }
    const type = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg"].find((t) => MediaRecorder.isTypeSupported?.(t)) ?? "";
    const mr = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
    const chunks: Blob[] = [];
    const started = Date.now();
    mr.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    mr.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      setRec(null);
      const blob = new Blob(chunks, { type: baseMime(mr.mimeType || type || "audio/webm") });
      const stamp = new Date().toLocaleString("ko-KR", { dateStyle: "short", timeStyle: "short" });
      void save(blob, `음성 메모 ${stamp}`, (Date.now() - started) / 1000);
    };
    const timer = setTimeout(() => mr.state === "recording" && mr.stop(), VOICE_MAX_SECONDS * 1000);
    mr.start(1000);
    setNow(Date.now());
    setRec({ started, stop: () => { clearTimeout(timer); if (mr.state === "recording") mr.stop(); } });
  };

  const remove = async () => {
    if (!confirm("이 녹음을 삭제할까요? 되돌릴 수 없어요.")) return;
    await sb.storage.from("voice").remove([data.path]);
    set(VOICE_DEFAULT);
  };

  if (data.path && !mine) {
    const who = members.find((m) => m.user_id === data.owner)?.profile.display_name ?? "다른 사용자";
    return (
      <Shell icon="🎙️" title="음성" className="nb-voice">
        <div className="flex items-center gap-2 text-sm text-muted" data-voice-locked role="note">
          <Lock size={14} /> {who}님의 비공개 음성이에요. 녹음한 사람만 들을 수 있어요.
        </div>
      </Shell>
    );
  }

  return (
    <Shell icon="🎙️" title="음성" className="nb-voice">
      <div data-voice={data.path || "empty"}>
        {data.path ? (
          <div className="flex flex-wrap items-center gap-2">
            {url ? <audio controls preload="metadata" src={url} className="h-9 max-w-full flex-1" data-voice-audio /> : <span className="text-sm text-muted">불러오는 중…</span>}
            <span className="text-xs text-muted">{data.seconds ? formatSeconds(data.seconds) : ""}</span>
            <span className="inline-flex items-center gap-1 text-xs text-muted" title="녹음한 나만 들을 수 있어요"><Lock size={11} /> 나만 듣기</span>
            {editable && <button title="녹음 삭제" onClick={remove} className="rounded p-1 text-muted hover:bg-hover"><Trash2 size={14} /></button>}
          </div>
        ) : editable ? (
          <div className="flex flex-wrap items-center gap-2 text-sm">
            {rec ? (
              <button data-voice-stop onClick={rec.stop} className="inline-flex items-center gap-1.5 rounded-md bg-red-500 px-2.5 py-1 text-white">
                <Square size={12} /> 멈추고 저장 · {formatSeconds((now - rec.started) / 1000)}
              </button>
            ) : (
              <button data-voice-record disabled={busy} onClick={start} className="inline-flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1 hover:bg-hover disabled:opacity-50">
                <Mic size={14} /> {busy ? "저장하는 중…" : "녹음"}
              </button>
            )}
            {!rec && (
              <button disabled={busy} onClick={() => input.current?.click()} className="inline-flex items-center gap-1.5 rounded-md border border-line px-2.5 py-1 hover:bg-hover disabled:opacity-50">
                <Upload size={14} /> 파일 올리기
              </button>
            )}
            <span className="text-xs text-muted">나만 들을 수 있어요 · 최대 10분</span>
            <input ref={input} type="file" accept={VOICE_TYPES.join(",") + ",.m4a,.mp3"} className="hidden" data-voice-input
              onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void save(f, f.name, 0); }} />
          </div>
        ) : (
          <span className="text-sm text-muted">녹음이 없어요.</span>
        )}
        {error && <p className="mt-1 text-xs text-red-500" role="alert">{error}</p>}
      </div>
    </Shell>
  );
}
