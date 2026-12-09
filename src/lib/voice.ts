/** Private voice notes: files live at "<owner id>/<uuid>.<ext>" in the private "voice" bucket. */
export const VOICE_MAX_BYTES = 25 * 1024 * 1024;
export const VOICE_MAX_SECONDS = 10 * 60;
export const VOICE_TYPES = ["audio/webm", "audio/ogg", "audio/mp4", "audio/mpeg", "audio/aac", "audio/wav", "audio/x-wav", "audio/x-m4a"];
const EXT: Record<string, string> = {
  "audio/webm": "webm", "audio/ogg": "ogg", "audio/mp4": "m4a", "audio/x-m4a": "m4a", "audio/mpeg": "mp3",
  "audio/aac": "aac", "audio/wav": "wav", "audio/x-wav": "wav",
};

export type VoiceData = { path: string; owner: string; name: string; size: number; seconds: number; mime: string };
export const VOICE_DEFAULT: VoiceData = { path: "", owner: "", name: "", size: 0, seconds: 0, mime: "" };

/** "audio/webm;codecs=opus" → "audio/webm"; file extensions fill in for an empty type. */
export function baseMime(type: string, name = ""): string {
  const t = type.split(";")[0].trim().toLowerCase();
  if (t) return t === "audio/m4a" ? "audio/x-m4a" : t;
  const ext = name.split(".").pop()?.toLowerCase();
  return Object.entries(EXT).find(([, e]) => e === ext)?.[0] ?? "";
}

export function voicePath(ownerId: string, id: string, mime: string) {
  return `${ownerId}/${id}.${EXT[mime] ?? "webm"}`;
}

export function checkAudio(file: { type: string; name: string; size: number }): string | null {
  if (!VOICE_TYPES.includes(baseMime(file.type, file.name))) return "녹음 파일(webm, m4a, mp3, ogg, wav, aac)만 올릴 수 있어요.";
  if (file.size > VOICE_MAX_BYTES) return "25MB 이하 파일만 올릴 수 있어요.";
  if (file.size === 0) return "빈 파일이에요.";
  return null;
}

export function formatSeconds(s: number) {
  const n = Math.max(0, Math.round(s));
  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
}
