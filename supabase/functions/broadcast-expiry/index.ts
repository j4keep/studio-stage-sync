import { createClient } from "npm:@supabase/supabase-js@2";
import { RoomServiceClient } from "npm:livekit-server-sdk@2.9.0";
import { authenticateCronRequest } from "../_shared/cron-auth.ts";
import { isServiceCaller } from "../_shared/service-caller.ts";

// Closes budgeted broadcasts that ran out of time, were ended, lost their plan, or whose host has left.
// Called by the managed scheduler (or a service credential); never reachable with a member or anonymous key.
// A broadcast is first marked closing (new joins refused, discovery cleared, room deleted), and only settled once
// every 60-second join pass issued before that has expired, so an old pass cannot bring the room back unnoticed.
// A 60-second join pass is honoured by the live provider for about one more minute (its clock allowance), measured
// with a real room: a pass still joined 92 seconds after it was issued. Settle only after that window.
const QUARANTINE_MS = 150_000;
const HOST_ABSENT_MS = 120_000;
const missing = (e: unknown) => /not.?found|does not exist|404/i.test(String((e as Error)?.message ?? e));

Deno.serve(async (req) => {
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (req.method !== "POST" || !key) return new Response("Unauthorized", { status: 401 });
  if (authenticateCronRequest(req) !== null && !(await isServiceCaller(req))) return new Response("Unauthorized", { status: 401 });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
  const url = Deno.env.get("LIVEKIT_URL"), api = Deno.env.get("LIVEKIT_API_KEY"), secret = Deno.env.get("LIVEKIT_API_SECRET");
  if (!url || !api || !secret) return new Response("Unavailable", { status: 503 });
  const lk = new RoomServiceClient(url.replace(/^ws/, "http"), api, secret);

  const pass = async () => {
  // A plan that ended or was downgraded shortens what is still open.
  const clamp = await db.rpc("yaj_broadcast_clamp_expiry");
  const { data, error } = await db.from("broadcast_host_sessions")
    .select("id,host_id,room,started_at,expires_at,closing_at,host_absent_at").is("ended_at", null).limit(200);
  if (error) return null;

  let closing = 0, closed = 0, failed = 0, open = 0; let soonest: number | null = null;
  for (const s of data ?? []) {
    try {
      const now = Date.now();
      let due = !!s.closing_at || Date.parse(s.expires_at) <= now;
      if (!due) {
        // Host presence: a broadcast whose host has been gone for two minutes is closed instead of running on.
        let present = false;
        try {
          const people = await lk.listParticipants(s.room);
          present = people.some((p) => p.identity === s.host_id || p.identity.startsWith(`${s.host_id}~`));
        } catch (e) {
          if (!missing(e)) throw e;
        }
        const grace = now - Date.parse(s.started_at) < HOST_ABSENT_MS;
        if (present || grace) {
          if (s.host_absent_at) await db.from("broadcast_host_sessions").update({ host_absent_at: null }).eq("id", s.id).is("ended_at", null);
        } else if (!s.host_absent_at) {
          await db.from("broadcast_host_sessions").update({ host_absent_at: new Date(now).toISOString() }).eq("id", s.id).is("ended_at", null);
        } else if (now - Date.parse(s.host_absent_at) >= HOST_ABSENT_MS) {
          due = true;
        }
        if (!due) { open++; const e = Date.parse(s.expires_at); if (soonest === null || e < soonest) soonest = e; continue; }
      }
      const end = await db.rpc("yaj_begin_broadcast_close", { p_host: s.host_id, p_room: s.room });
      if (end.error || !end.data?.ok) throw new Error("close failed");
      try { await lk.deleteRoom(s.room); } catch (e) { if (!missing(e)) throw e; }
      // Settle only after every short join pass issued before closing has expired; the room is deleted again each run.
      if (!s.closing_at || now - Date.parse(s.closing_at) < QUARANTINE_MS) { closing++; continue; }
      const finish = await db.rpc("broadcast_host_finish", { p_host: s.host_id, p_room: s.room, p_session: s.id });
      if (finish.error) throw finish.error;
      if (finish.data) closed++;
    } catch {
      failed++;
    }
  }
  return { open, closing, closed, failed, soonest, shortened: clamp.error ? null : clamp.data, ok: !(failed || clamp.error) };
  };

  const first = await pass();
  if (!first) return new Response("Unavailable", { status: 503 });
  // Between two scheduled runs: close a broadcast at the moment its time runs out instead of up to a minute later,
  // and keep deleting rooms that are closing so a late join pass is removed within seconds. Runs only while a
  // broadcast is open, so it adds nothing when the app is idle.
  if (first.open + first.closing > 0) {
    const follow = (async () => {
      const until = Date.now() + 56_000;
      let next = first.soonest;
      while (Date.now() < until) {
        const wait = next !== null && next - Date.now() < 5_000 ? Math.max(next - Date.now() + 250, 250) : 5_000;
        if (Date.now() + wait >= until) break;
        await new Promise((r) => setTimeout(r, wait));
        const again = await pass().catch(() => null);
        if (!again || again.open + again.closing === 0) break;
        next = again.soonest;
      }
    })();
    const rt = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime;
    if (rt?.waitUntil) rt.waitUntil(follow); else follow.catch(() => {});
  }
  const { ok, soonest: _s, ...counts } = first;
  return Response.json(counts, { status: ok ? 200 : 503 });
});
