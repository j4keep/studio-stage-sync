import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { QUOTA_ENV, quotaEnforced, requireAiUser, reserveQuota } from "../_shared/ai-guard.ts";

const cors = { "Access-Control-Allow-Origin": "*" };
const URL_ = Deno.env.get("SUPABASE_URL") ?? "https://cdcdlqbjyptamtleitdp.supabase.co";
const ANON = Deno.env.get("SUPABASE_ANON_KEY") ??
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImNkY2RscWJqeXB0YW10bGVpdGRwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzA5ODQ2MTEsImV4cCI6MjA4NjU2MDYxMX0.mKZFu0q_B5QHxNU-SIJCHfgswV9lQ9KfMa3knBmpDq4";
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const opts = { sanitizeOps: false, sanitizeResources: false };

function stub(result: unknown, status = 200) {
  const calls: string[] = [];
  const fn = ((input: Request | URL | string) => {
    calls.push(String(input instanceof Request ? input.url : input));
    return Promise.resolve(new Response(JSON.stringify(result), { status, headers: { "Content-Type": "application/json" } }));
  }) as typeof fetch;
  return { fn, calls };
}

Deno.test("audited features default to enforcement and explicit overrides stay allowlisted", () => {
  for (const f of ["ask-yaj", "yaj-image", "yaj-jobs-ai", "yaj-voice"]) {
    assertEquals(quotaEnforced(f, "off"), false);
    assertEquals(quotaEnforced(f, ""), false);
    assertEquals(quotaEnforced(f, "true"), false);
    assertEquals(quotaEnforced(f, "*"), false);
  }
  const before = Deno.env.get(QUOTA_ENV);
  Deno.env.delete(QUOTA_ENV);
  try {
    for (const f of ["ask-yaj","yaj-image","yaj-jobs-ai","yaj-document"]) assertEquals(quotaEnforced(f), true);
    assertEquals(quotaEnforced("yaj-voice"), false);
  } finally { if (before !== undefined) Deno.env.set(QUOTA_ENV,before); }
  assertEquals(quotaEnforced("yaj-image", "ask-yaj, yaj-image"), true);
  assertEquals(quotaEnforced("ask-yaj", "ask-yaj, yaj-image"), true);
  assertEquals(quotaEnforced("yaj-jobs-ai", "ask-yaj, yaj-image"), false);
  assertEquals(quotaEnforced("yaj-voice", "yaj-voice,yaj-transcribe,generate-music"), false);
});

Deno.test("log-only mode still lets a signed-out caller through", opts, async () => {
  Deno.env.set(QUOTA_ENV,"off");
  try {
    const res = await requireAiUser(new Request("http://x", { method: "POST" }), "yaj-image", cors);
    assert(!(res instanceof Response));
    assertEquals(res.userId, null);
  } finally { Deno.env.delete(QUOTA_ENV); }
});

Deno.test("enforcement mode refuses a signed-out caller with 401", opts, async () => {
  Deno.env.set(QUOTA_ENV, "yaj-image");
  try {
    const res = await requireAiUser(new Request("http://x", { method: "POST" }), "yaj-image", cors);
    assert(res instanceof Response);
    assertEquals(res.status, 401);
    await res.body?.cancel();
    const other = await requireAiUser(new Request("http://x", { method: "POST" }), "yaj-voice", cors);
    assert(!(other instanceof Response), "endpoints outside the opt-in list keep log-only behaviour");
  } finally {
    Deno.env.delete(QUOTA_ENV);
  }
});

Deno.test("reservation fails closed with 503 when the database is unavailable", opts, async () => {
  const noKey = await reserveQuota(crypto.randomUUID(), "yaj-image", cors, { url: "http://127.0.0.1:9", serviceKey: "" });
  assertEquals(noKey?.status, 503);
  const down = stub({ message: "boom" }, 500);
  const res = await reserveQuota(crypto.randomUUID(), "yaj-image", cors, { url: "http://db.invalid", serviceKey: "k", fetch: down.fn });
  assertEquals(res?.status, 503);
  const odd = stub({ nonsense: true });
  const res2 = await reserveQuota(crypto.randomUUID(), "yaj-image", cors, { url: "http://db.invalid", serviceKey: "k", fetch: odd.fn });
  assertEquals(res2?.status, 503);
  const thrower = (() => Promise.reject(new Error("network down"))) as typeof fetch;
  const res3 = await reserveQuota(crypto.randomUUID(), "yaj-image", cors, { url: "http://db.invalid", serviceKey: "k", fetch: thrower });
  assertEquals(res3?.status, 503);
});

Deno.test("exhausted quota returns 429; an admitted request makes one reservation call and no separate log write", opts, async () => {
  const out = stub({ allowed: false, window: "utc_month", limit: 3, used: 3, resets_at: new Date(Date.now() + 60_000).toISOString() });
  const res = await reserveQuota(crypto.randomUUID(), "yaj-image", cors, { url: "http://db.invalid", serviceKey: "k", fetch: out.fn });
  assertEquals(res?.status, 429);
  assert(Number(res?.headers.get("Retry-After")) >= 1);
  assertEquals((await res!.json()).code, "quota_exhausted");

  const ok = stub({ allowed: true, limit: 3, used: 1 });
  assertEquals(await reserveQuota(crypto.randomUUID(), "yaj-image", cors, { url: "http://db.invalid", serviceKey: "k", fetch: ok.fn }), null);
  assertEquals(ok.calls.length, 1);
  assert(ok.calls[0].endsWith("/rest/v1/rpc/reserve_ai_quota"));
});

Deno.test("live: a signed-out caller cannot execute the reservation RPC directly", opts, async () => {
  const res = await fetch(`${URL_}/rest/v1/rpc/reserve_ai_quota`, {
    method: "POST",
    headers: { apikey: ANON, Authorization: `Bearer ${ANON}`, "Content-Type": "application/json" },
    body: JSON.stringify({ p_user_id: crypto.randomUUID(), p_feature: "yaj-image" }),
  });
  const text = await res.text();
  assert([401, 403].includes(res.status), `expected refusal, got ${res.status} ${text}`);
  assert(!text.includes('"allowed"'));
});

Deno.test({
  name: "live: 20 simultaneous reservations for one account admit exactly the free limit of 3",
  ignore: !SERVICE,
  ...opts,
  fn: async () => {
    const { createClient } = await import("npm:@supabase/supabase-js@2");
    const db = createClient(URL_, SERVICE!, { auth: { persistSession: false, autoRefreshToken: false } });
    const fixture = crypto.randomUUID(); // not an account: no auth user, profile or subscription
    try {
      const results = await Promise.all(Array.from({ length: 20 }, () => db.rpc("reserve_ai_quota", { p_user_id: fixture, p_feature: "yaj-image" })));
      for (const r of results) assert(!r.error, r.error?.message);
      assertEquals(results.filter((r) => r.data.allowed).length, 3);
      const { count } = await db.from("ai_usage_events").select("id", { count: "exact", head: true }).eq("user_id", fixture);
      assertEquals(count, 3);
    } finally {
      await db.from("ai_usage_events").delete().eq("user_id", fixture);
    }
  },
});

Deno.test("default membership quotas reject signed-out chat, image, job and document requests", opts, async () => {
  const before = Deno.env.get(QUOTA_ENV);
  Deno.env.delete(QUOTA_ENV);
  try {
    for (const feature of ["ask-yaj","yaj-image","yaj-jobs-ai","yaj-document"]) {
      const r = await requireAiUser(new Request("http://x",{method:"POST"}),feature,cors);
      assert(r instanceof Response);
      assertEquals(r.status,401);
      await r.body?.cancel();
    }
  } finally { if (before !== undefined) Deno.env.set(QUOTA_ENV,before); }
});
