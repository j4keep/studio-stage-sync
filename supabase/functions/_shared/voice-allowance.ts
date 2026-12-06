import { createClient } from "npm:@supabase/supabase-js@2";
import { overrideOn } from "./enforcement.ts";

/**
 * Voice allowance in measured seconds. On by default; explicit off is rollback.
 * Duration always comes from bytes the backend holds: the WAV a caller uploads, or the MP3 the speech model returns.
 * Nothing a caller says about duration is read.
 */
export const VOICE_ENV = "AI_VOICE_MINUTES_ENFORCE";
export const MAX_HOLD_SECONDS = 1800;
export type VoiceSource = "transcribe" | "speech" | "chat-audio";

export function voiceEnforced(raw: string | undefined = Deno.env.get(VOICE_ENV)): boolean {
  return raw === undefined || raw === "on";
}

/** The secret decides for everyone; a per-account test override can apply the allowance to one account while it is off. */
export async function voiceEnforcedFor(userId: string | null): Promise<boolean> {
  return voiceEnforced() || await overrideOn(userId, "ai_voice");
}
function tag(b: Uint8Array, at: number): string {
  return String.fromCharCode(b[at], b[at + 1], b[at + 2], b[at + 3]);
}

/**
 * Whole seconds (rounded up, at least 1) of an uncompressed PCM WAV, or null when the bytes are not one.
 * Uses the bytes actually present after the data header rather than the size the header claims, so a
 * shrunken size field cannot hide audio; trailing chunks are counted as audio (never under-counts).
 */
export function wavSeconds(b: Uint8Array): number | null {
  if (b.length < 44 || tag(b, 0) !== "RIFF" || tag(b, 8) !== "WAVE") return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let pos = 12;
  let byteRate = 0;
  while (pos + 8 <= b.length) {
    const id = tag(b, pos);
    const size = v.getUint32(pos + 4, true);
    if (id === "fmt ") {
      if (size < 16 || pos + 24 > b.length) return null;
      const format = v.getUint16(pos + 8, true);
      const channels = v.getUint16(pos + 10, true);
      const rate = v.getUint32(pos + 12, true);
      const bits = v.getUint16(pos + 22, true);
      if (format !== 1 || channels < 1 || channels > 2 || rate < 8000 || rate > 48000 || ![8, 16, 24, 32].includes(bits)) return null;
      byteRate = rate * channels * (bits / 8);
      if (v.getUint32(pos + 16, true) !== byteRate) return null;
    } else if (id === "data") {
      if (!byteRate) return null;
      const present = b.length - (pos + 8);
      if (present <= 0) return null;
      return Math.max(1, Math.ceil(present / byteRate));
    }
    pos += 8 + size + (size % 2);
  }
  return null;
}

const BITRATE_V1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const BITRATE_V2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const RATES: Record<number, number[]> = { 3: [44100, 48000, 32000], 2: [22050, 24000, 16000], 0: [11025, 12000, 8000] };

/** Whole seconds (rounded up, at least 1) of an MPEG Layer III stream by walking its frames, or null when it does not parse cleanly. */
export function mp3Seconds(b: Uint8Array): number | null {
  let pos = 0;
  if (b.length > 10 && b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) {
    pos = 10 + (((b[6] & 0x7f) << 21) | ((b[7] & 0x7f) << 14) | ((b[8] & 0x7f) << 7) | (b[9] & 0x7f));
  }
  const start = pos;
  let seconds = 0;
  let frames = 0;
  let skipped = 0;
  while (pos + 4 <= b.length) {
    const version = (b[pos + 1] >> 3) & 3;
    const rates = RATES[version];
    const bitrate = (version === 3 ? BITRATE_V1 : BITRATE_V2)[b[pos + 2] >> 4];
    const rate = rates?.[(b[pos + 2] >> 2) & 3];
    if (b[pos] !== 0xff || (b[pos + 1] & 0xe0) !== 0xe0 || ((b[pos + 1] >> 1) & 3) !== 1 || !bitrate || !rate) {
      pos++;
      skipped++;
      continue;
    }
    const samples = version === 3 ? 1152 : 576;
    pos += Math.floor((samples / 8) * bitrate * 1000 / rate) + ((b[pos + 2] >> 1) & 1);
    seconds += samples / rate;
    frames++;
  }
  if (!frames || skipped > Math.max(256, (b.length - start) / 10)) return null;
  return Math.max(1, Math.ceil(seconds - 1e-6));
}

/** Upper bound for speech generated from this many characters: well below any natural speaking rate. */
export function speechBoundSeconds(chars: number): number {
  return Math.min(MAX_HOLD_SECONDS, Math.ceil(Math.max(0, chars) / 10) + 5);
}

type Opts = { url?: string; serviceKey?: string; fetch?: typeof fetch };
function db(opts: Opts) {
  const url = opts.url ?? Deno.env.get("SUPABASE_URL");
  const key = opts.serviceKey ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: opts.fetch ? { fetch: opts.fetch } : undefined,
  });
}
function deny(status: number, body: Record<string, unknown>, cors: Record<string, string>, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, ...extra, "Content-Type": "application/json" } });
}

/**
 * Holds seconds for a verified account before the upstream call. Returns the hold id, or the Response to send back.
 * Fails closed: no account is 401, a database problem is 503, no allowance left is 429.
 */
export async function holdVoice(
  userId: string | null,
  source: VoiceSource,
  seconds: number,
  cors: Record<string, string>,
  opts: Opts = {},
): Promise<Response | { id: string }> {
  if (!userId) return deny(401, { error: "Please sign in to use voice.", code: "sign_in_required" }, cors);
  if (!Number.isInteger(seconds) || seconds < 1) return deny(400, { error: "That audio could not be measured.", code: "audio_unmeasurable" }, cors);
  if (seconds > MAX_HOLD_SECONDS) return deny(413, { error: "That audio is too long. Keep clips under 30 minutes.", code: "audio_too_long" }, cors);
  const unavailable = () => deny(503, { error: "Voice is temporarily unavailable. Please try again shortly.", code: "quota_unavailable" }, cors, { "Retry-After": "30" });
  try {
    const client = db(opts);
    if (!client) return unavailable();
    const { data, error } = await client.rpc("reserve_ai_voice_seconds", { p_user_id: userId, p_source: source, p_seconds: seconds });
    if (error || !data || typeof data.allowed !== "boolean") {
      console.error("voice hold failed", error?.message ?? "unexpected response");
      return unavailable();
    }
    if (data.allowed) return typeof data.reservation_id === "string" ? { id: data.reservation_id } : unavailable();
    const resetMs = Date.parse(String(data.resets_at));
    const retry = Number.isFinite(resetMs) ? Math.max(1, Math.ceil((resetMs - Date.now()) / 1000)) : 3600;
    return deny(429, {
      error: "You have used your voice minutes for this month.",
      code: "quota_exhausted",
      feature: "voice",
      unit: "seconds",
      window: data.window,
      limit: data.limit,
      used: data.used,
      requested: seconds,
      resets_at: data.resets_at,
    }, cors, { "Retry-After": String(retry) });
  } catch (e) {
    console.error("voice hold failed", e);
    return unavailable();
  }
}

/** Settles a hold to the measured seconds. A hold that cannot be settled keeps counting at its full bound. */
export async function settleVoice(id: string, seconds: number, opts: Opts = {}): Promise<boolean> {
  try {
    const client = db(opts);
    if (!client) return false;
    const { data, error } = await client.rpc("settle_ai_voice_seconds", {
      p_reservation_id: id,
      p_actual_seconds: Math.max(0, Math.ceil(seconds)),
    });
    if (error) console.error("voice settle failed", error.message);
    return data === true;
  } catch (e) {
    console.error("voice settle failed", e);
    return false;
  }
}
