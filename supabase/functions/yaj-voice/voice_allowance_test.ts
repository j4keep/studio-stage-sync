import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { holdVoice, mp3Seconds, settleVoice, speechBoundSeconds, voiceEnforced, wavSeconds } from "../_shared/voice-allowance.ts";

const cors = { "Access-Control-Allow-Origin": "*" };
const URL_ = Deno.env.get("SUPABASE_URL") ?? "https://cdcdlqbjyptamtleitdp.supabase.co";
const ANON = Deno.env.get("SUPABASE_ANON_KEY") ??
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImNkY2RscWJqeXB0YW10bGVpdGRwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzA5ODQ2MTEsImV4cCI6MjA4NjU2MDYxMX0.mKZFu0q_B5QHxNU-SIJCHfgswV9lQ9KfMa3knBmpDq4";
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const opts = { sanitizeOps: false, sanitizeResources: false };

function stub(result: unknown, status = 200) {
  const calls: { url: string; body: string }[] = [];
  const fn = (async (input: Request | URL | string, init?: RequestInit) => {
    const body = input instanceof Request ? await input.clone().text() : String(init?.body ?? "");
    calls.push({ url: String(input instanceof Request ? input.url : input), body });
    return new Response(JSON.stringify(result), { status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return { fn, calls };
}
const down = { url: "http://db.invalid", serviceKey: "k" };

function wav(o: { rate?: number; channels?: number; bits?: number; format?: number; data: number; claim?: number; byteRate?: number; extra?: number }) {
  const rate = o.rate ?? 16000, channels = o.channels ?? 1, bits = o.bits ?? 16;
  const b = new Uint8Array(44 + o.data + (o.extra ?? 0));
  const v = new DataView(b.buffer);
  const put = (at: number, s: string) => { for (let i = 0; i < s.length; i++) b[at + i] = s.charCodeAt(i); };
  put(0, "RIFF"); v.setUint32(4, 36 + o.data, true); put(8, "WAVE"); put(12, "fmt ");
  v.setUint32(16, 16, true); v.setUint16(20, o.format ?? 1, true); v.setUint16(22, channels, true);
  v.setUint32(24, rate, true); v.setUint32(28, o.byteRate ?? rate * channels * bits / 8, true);
  v.setUint16(32, channels * bits / 8, true); v.setUint16(34, bits, true);
  put(36, "data"); v.setUint32(40, o.claim ?? o.data, true);
  return b;
}

function mp3(frames: number, id3 = 0) {
  const len = 144; // MPEG-2 Layer III, 48 kbps, 24 kHz: 576 samples per frame
  const b = new Uint8Array(id3 + frames * len);
  if (id3) { b.set([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, ((id3 - 10) >> 7) & 0x7f, (id3 - 10) & 0x7f]); }
  for (let i = 0; i < frames; i++) b.set([0xff, 0xf3, 0x64, 0xc4], id3 + i * len);
  return b;
}

Deno.test("voice enforcement defaults on and supports explicit rollback", () => {
  for (const v of ["off", "", "true", "1", "ON", " on", "yaj-voice"]) assertEquals(voiceEnforced(v), false);
  const before = Deno.env.get("AI_VOICE_MINUTES_ENFORCE");
  Deno.env.delete("AI_VOICE_MINUTES_ENFORCE");
  try { assertEquals(voiceEnforced(), true); } finally { if (before !== undefined) Deno.env.set("AI_VOICE_MINUTES_ENFORCE",before); }
  assertEquals(voiceEnforced("on"), true);
});

Deno.test("WAV length comes from the bytes present, rounded up", () => {
  assertEquals(wavSeconds(wav({ data: 32000 })), 1);
  assertEquals(wavSeconds(wav({ data: 32001 })), 2);
  assertEquals(wavSeconds(wav({ data: 32000 * 90 })), 90);
  assertEquals(wavSeconds(wav({ rate: 48000, channels: 2, data: 192000 * 3 })), 3);
  assertEquals(wavSeconds(wav({ data: 100 })), 1);
});

Deno.test("a WAV header cannot hide audio by claiming a smaller size", () => {
  assertEquals(wavSeconds(wav({ data: 32000 * 60, claim: 32000 })), 60);
  assertEquals(wavSeconds(wav({ data: 32000 * 60, claim: 0 })), 60);
  assertEquals(wavSeconds(wav({ data: 32000, claim: 32000, extra: 32000 * 9 })), 10);
});

Deno.test("WAV files whose length cannot be trusted are rejected", () => {
  assertEquals(wavSeconds(new Uint8Array(0)), null);
  assertEquals(wavSeconds(new Uint8Array(2048)), null);
  assertEquals(wavSeconds(wav({ data: 32000 }).subarray(0, 40)), null);
  assertEquals(wavSeconds(wav({ data: 32000, format: 3 })), null, "float");
  assertEquals(wavSeconds(wav({ data: 32000, format: 0xfffe })), null, "extensible");
  assertEquals(wavSeconds(wav({ data: 32000, rate: 192000 })), null, "inflated sample rate");
  assertEquals(wavSeconds(wav({ data: 32000, rate: 4000 })), null);
  assertEquals(wavSeconds(wav({ data: 32000, channels: 8 })), null, "inflated channel count");
  assertEquals(wavSeconds(wav({ data: 32000, byteRate: 999999 })), null, "inconsistent byte rate");
  assertEquals(wavSeconds(wav({ data: 0 })), null, "no audio");
  const noData = wav({ data: 32000 }); noData.set([0x4c, 0x49, 0x53, 0x54], 36);
  assertEquals(wavSeconds(noData), null, "no data chunk");
  const dataFirst = wav({ data: 32000 }); dataFirst.set([0x4a, 0x55, 0x4e, 0x4b], 12);
  assertEquals(wavSeconds(dataFirst), null, "no format before data");
});

Deno.test("MP3 length is counted frame by frame", () => {
  assertEquals(mp3Seconds(mp3(100)), 3); // 2.4 s
  assertEquals(mp3Seconds(mp3(1250)), 30);
  assertEquals(mp3Seconds(mp3(1250, 266)), 30, "tag is skipped");
  assertEquals(mp3Seconds(mp3(1)), 1);
  assertEquals(mp3Seconds(new Uint8Array(5000)), null);
  assertEquals(mp3Seconds(new Uint8Array(0)), null);
  const noisy = new Uint8Array(20000); noisy.set(mp3(10));
  assertEquals(mp3Seconds(noisy), null, "mostly unreadable stream is not trusted");
});

Deno.test("the speech bound grows with the text and stays inside the hold limit", () => {
  assertEquals(speechBoundSeconds(0), 5);
  assertEquals(speechBoundSeconds(4000), 405);
  assertEquals(speechBoundSeconds(10_000_000), 1800);
});

Deno.test("a hold needs a verified account, a sane length and a working database", opts, async () => {
  const out = stub({ allowed: true, reservation_id: crypto.randomUUID() });
  const anon = await holdVoice(null, "speech", 10, cors, { ...down, fetch: out.fn });
  assert(anon instanceof Response); assertEquals(anon.status, 401);
  for (const bad of [0, -1, 1.5, NaN]) {
    const r = await holdVoice(crypto.randomUUID(), "speech", bad, cors, { ...down, fetch: out.fn });
    assert(r instanceof Response); assertEquals(r.status, 400);
  }
  const long = await holdVoice(crypto.randomUUID(), "transcribe", 1801, cors, { ...down, fetch: out.fn });
  assert(long instanceof Response); assertEquals(long.status, 413);
  assertEquals(out.calls.length, 0, "nothing reached the database");

  const noKey = await holdVoice(crypto.randomUUID(), "speech", 10, cors, { url: "http://127.0.0.1:9", serviceKey: "" });
  assert(noKey instanceof Response); assertEquals(noKey.status, 503);
  for (const broken of [stub({ message: "boom" }, 500).fn, stub({ nonsense: true }).fn, stub({ allowed: true }).fn,
    (() => Promise.reject(new Error("network down"))) as typeof fetch]) {
    const r = await holdVoice(crypto.randomUUID(), "speech", 10, cors, { ...down, fetch: broken });
    assert(r instanceof Response); assertEquals(r.status, 503);
  }
});

Deno.test("an exhausted allowance is 429 in seconds; an admitted hold makes one call with the measured seconds", opts, async () => {
  const full = stub({ allowed: false, window: "utc_month", limit: 300, used: 290, resets_at: new Date(Date.now() + 60_000).toISOString() });
  const res = await holdVoice(crypto.randomUUID(), "speech", 30, cors, { ...down, fetch: full.fn });
  assert(res instanceof Response); assertEquals(res.status, 429);
  const body = await res.json();
  assertEquals([body.code, body.unit, body.requested], ["quota_exhausted", "seconds", 30]);

  const id = crypto.randomUUID(), user = crypto.randomUUID();
  const ok = stub({ allowed: true, reservation_id: id });
  const hold = await holdVoice(user, "transcribe", 42, cors, { ...down, fetch: ok.fn });
  assert(!(hold instanceof Response)); assertEquals(hold.id, id);
  assertEquals(ok.calls.length, 1);
  assert(ok.calls[0].url.endsWith("/rest/v1/rpc/reserve_ai_voice_seconds"));
  assertEquals(JSON.parse(ok.calls[0].body), { p_user_id: user, p_source: "transcribe", p_seconds: 42 });
});

Deno.test("settling reports whether the hold was settled and never throws", opts, async () => {
  const yes = stub(true);
  assertEquals(await settleVoice(crypto.randomUUID(), 12.2, { ...down, fetch: yes.fn }), true);
  assertEquals(JSON.parse(yes.calls[0].body).p_actual_seconds, 13);
  assertEquals(await settleVoice(crypto.randomUUID(), 5, { ...down, fetch: stub(false).fn }), false);
  assertEquals(await settleVoice(crypto.randomUUID(), 5, { ...down, fetch: stub({ message: "x" }, 500).fn }), false);
  assertEquals(await settleVoice(crypto.randomUUID(), 5, { ...down, fetch: (() => Promise.reject(new Error("x"))) as typeof fetch }), false);
});

Deno.test("live: a signed-out caller cannot hold, settle or read the voice ledger", opts, async () => {
  const h = { apikey: ANON, Authorization: `Bearer ${ANON}`, "Content-Type": "application/json" };
  const calls: [string, RequestInit][] = [
    ["rpc/reserve_ai_voice_seconds", { method: "POST", headers: h, body: JSON.stringify({ p_user_id: crypto.randomUUID(), p_source: "speech", p_seconds: 1 }) }],
    ["rpc/settle_ai_voice_seconds", { method: "POST", headers: h, body: JSON.stringify({ p_reservation_id: crypto.randomUUID(), p_actual_seconds: 0 }) }],
    ["ai_voice_usage?select=id", { headers: h }],
    ["ai_voice_limits?select=tier", { headers: h }],
    ["ai_voice_usage", { method: "POST", headers: h, body: JSON.stringify({ user_id: crypto.randomUUID(), source: "speech", reserved_seconds: 1 }) }],
  ];
  for (const [path, init] of calls) {
    const res = await fetch(`${URL_}/rest/v1/${path}`, init);
    const text = await res.text();
    assert([401, 403].includes(res.status), `${path}: expected refusal, got ${res.status} ${text}`);
  }
});

Deno.test({
  name: "live: simultaneous holds never pass the free limits (300 seconds of voice, 5 documents)",
  ignore: !SERVICE,
  ...opts,
  fn: async () => {
    const { createClient } = await import("npm:@supabase/supabase-js@2");
    const db = createClient(URL_, SERVICE!, { auth: { persistSession: false, autoRefreshToken: false } });
    const fixture = crypto.randomUUID(); // not an account: no auth user, profile or subscription
    try {
      const holds = await Promise.all(Array.from({ length: 20 }, () =>
        db.rpc("reserve_ai_voice_seconds", { p_user_id: fixture, p_source: "speech", p_seconds: 100 })));
      for (const r of holds) assert(!r.error, r.error?.message);
      const admitted = holds.filter((r) => r.data.allowed);
      assertEquals(admitted.length, 3);

      // replay: 10 simultaneous settles of one hold change it exactly once
      const id = admitted[0].data.reservation_id;
      const settles = await Promise.all(Array.from({ length: 10 }, (_, i) =>
        db.rpc("settle_ai_voice_seconds", { p_reservation_id: id, p_actual_seconds: 10 + i })));
      assertEquals(settles.filter((r) => r.data === true).length, 1);
      const { data: rows } = await db.from("ai_voice_usage").select("reserved_seconds,actual_seconds").eq("user_id", fixture);
      assertEquals(rows?.length, 3);
      const used = rows!.reduce((n, r) => n + (r.actual_seconds ?? r.reserved_seconds), 0);
      assert(used >= 210 && used <= 219);
      const again = await db.rpc("reserve_ai_voice_seconds", { p_user_id: fixture, p_source: "transcribe", p_seconds: 300 - used });
      assert(again.data.allowed, "seconds given back by settling can be used");
      const over = await db.rpc("reserve_ai_voice_seconds", { p_user_id: fixture, p_source: "chat-audio", p_seconds: 1 });
      assertEquals(over.data.allowed, false);

      const docs = await Promise.all(Array.from({ length: 20 }, () => db.rpc("reserve_ai_quota", { p_user_id: fixture, p_feature: "yaj-document" })));
      for (const r of docs) assert(!r.error, r.error?.message);
      assertEquals(docs.filter((r) => r.data.allowed).length, 5);
    } finally {
      await db.from("ai_voice_usage").delete().eq("user_id", fixture);
      await db.from("ai_usage_events").delete().eq("user_id", fixture);
    }
  },
});
