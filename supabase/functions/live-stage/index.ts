// Host-owned stage control for radio and podcast rooms.
// POST { action, room, kind?, requestId?, identity? } with the caller's session.
//   open      host opens (or reopens) the room's session
//   request   a signed-in account asks for a place: kind "guest" | "call_in", requestId
//   screen / unscreen / admit / decline   host decision on a requestId
//   revoke    host removes someone: requestId or their LiveKit identity
//   end       host ends the session: every pass is revoked and the LiveKit room is closed
// The database functions decide; this function then applies the result to people already connected, because an
// issued token stays valid until it expires and cannot be taken back any other way.

import { RoomServiceClient, TrackSource } from "npm:livekit-server-sdk@2.9.0";
import { createClient } from "npm:@supabase/supabase-js@2";
import { corsHeaders } from "npm:@supabase/supabase-js@2/cors";
import { z } from "npm:zod@3.23.8";
import { classifyRoom, validRoomName } from "../_shared/livekit-access.ts";
import { overrideOn } from "../_shared/enforcement.ts";

const Body = z.object({
  action: z.enum(["register", "open", "request", "screen", "unscreen", "admit", "decline", "revoke", "end"]),
  room: z.string().refine(validRoomName, "invalid room"),
  kind: z.enum(["guest", "call_in"]).optional(),
  requestId: z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/).optional(),
  identity: z.string().max(128).optional(),
});
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const SWEEP_MS = 130_000, SWEEP_EVERY_MS = 4_000;
/** After a room is closed: delete it again every few seconds until every 60-second join pass has expired. */
function sweepClosedRoom(svc: RoomServiceClient, room: string) {
  const work = (async () => {
    const until = Date.now() + SWEEP_MS;
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, SWEEP_EVERY_MS));
      try { await svc.deleteRoom(room); } catch { /* already gone */ }
    }
  })();
  const rt = (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime;
  if (rt?.waitUntil) rt.waitUntil(work); else work.catch(() => {});
}

const reply = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return reply(405, { ok: false, reason: "method_not_allowed" });
  try {
    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!jwt) return reply(401, { ok: false, reason: "unauthenticated" });
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!serviceKey) return reply(503, { ok: false, reason: "unavailable" });
    const asUser = createClient(supabaseUrl, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: `Bearer ${jwt}` } },
    });
    const { data: userData, error: userErr } = await asUser.auth.getUser(jwt);
    if (userErr || !userData?.user) return reply(401, { ok: false, reason: "unauthenticated" });
    const me = userData.user.id;

    const parsed = Body.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return reply(400, { ok: false, reason: "invalid_request", fields: parsed.error.flatten().fieldErrors });
    const { action, room, kind, requestId, identity } = parsed.data;
    const cls = classifyRoom(room).kind;
    // A Meet stage has no door on the server; only its host opening and ending it is recorded (for hosting time).
    const meet = cls === "meet-stage";
    if (cls !== "radio" && cls !== "legacy" && cls !== "circle-live" && !meet) return reply(400, { ok: false, reason: "not_a_stage_room" });
    if (meet && action !== "open" && action !== "end") return reply(400, { ok: false, reason: "not_a_stage_room" });
    if (action === "register" && !/^pod_[a-zA-Z0-9]{8,64}$/.test(room)) return reply(400, { ok: false, reason: "not_a_stage_room" });

    const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
    const rpc = async (fn: string, args: Record<string, unknown>) => {
      const { data, error } = await admin.rpc(fn, args);
      if (error || !data || typeof data !== "object") throw new Error("stage_rpc_failed");
      return data as Record<string, unknown>;
    };

    // Hosting time applies when the secret is on, or to one account under an expiring test override.
    const budgetEnabled = Deno.env.get("LIVE_HOST_ALLOWANCE_ENFORCE") === "on" || await overrideOn(me, "live_hosting");
    let budget: Record<string, unknown> | null = null;
    let result: Record<string, unknown>;
    if (action === "register") {
      // The account that creates or schedules a podcast room is recorded as its only host, before anyone is invited.
      result = await rpc("yaj_register_podcast_room", { p_host: me, p_room: room });
    } else if (action === "open") {
      if (meet && !budgetEnabled) {
        // Unchanged while hosting time is off: nothing is recorded for a Meet stage.
        if (classifyRoom(room).kind === "meet-stage" && (classifyRoom(room) as { hostId: string }).hostId !== me) return reply(403, { ok: false, reason: "not_host" });
        return reply(200, { ok: true, status: null, kind: null, applied: true, expires_at: null });
      }
      if (budgetEnabled) {
        result = await rpc("yaj_budgeted_stage_open",{p_host:me,p_room:room});
        budget = result;
      } else if (cls === "circle-live") {
        const {data,error}=await admin.from("circle_live_sessions").select("host_user_id").eq("room",room).eq("status","live").order("started_at",{ascending:false}).limit(1).maybeSingle();
        if(error)throw error;
        if(data?.host_user_id!==me)return reply(403,{ok:false,reason:"not_host"});
        result=await rpc("live_stage_open",{p_user:me,p_room:room});
      } else {
        result=await rpc("live_stage_open",{p_user:me,p_room:room});
      }
    } else if (action === "request") {
      if (!kind || !requestId) return reply(400, { ok: false, reason: "invalid_request" });
      result = await rpc("live_stage_request", { p_user: me, p_room: room, p_kind: kind, p_request_id: requestId });
    } else if (action === "end") {
      // A room that was opened on the hosting ledger is always closed through it, whatever the setting is now.
      result = await rpc("yaj_begin_broadcast_close", { p_host: me, p_room: room });
      if (result.ok !== true && result.reason === "no_live_session") {
        if (meet) return reply(200, { ok: true, status: null, kind: null, applied: true, expires_at: null });
        result = await rpc("live_stage_end", { p_host: me, p_room: room });
      }
    } else {
      // The account id is the part of a LiveKit identity before "~"; only revoke may name a person that way.
      const target = action === "revoke" && identity ? identity.split("~")[0] : null;
      if (target !== null && !UUID.test(target)) return reply(400, { ok: false, reason: "invalid_request" });
      if (!target && !requestId) return reply(400, { ok: false, reason: "invalid_request" });
      result = await rpc("live_stage_decide", {
        p_host: me, p_room: room, p_action: action, p_request_id: target ? null : requestId, p_target: target,
      });
    }
    if (result.ok !== true) {
      const reason = String(result.reason ?? "refused");
      return reply(reason === "not_host" ? 403 : reason === "room_not_found" ? 404 : 409, { ok: false, reason, ...(result.resets_at ? { resets_at: result.resets_at } : {}) });
    }

    // Apply the decision to connections that already exist. The database result stands even if this part fails;
    // "applied" tells the caller whether live connections were actually changed.
    let applied = true;
    const lkUrl = Deno.env.get("LIVEKIT_URL");
    const lkKey = Deno.env.get("LIVEKIT_API_KEY");
    const lkSecret = Deno.env.get("LIVEKIT_API_SECRET");
    if (action !== "register" && action !== "open" && action !== "request" && action !== "decline") {
      if (!lkUrl || !lkKey || !lkSecret) {
        applied = false;
      } else {
        const svc = new RoomServiceClient(lkUrl.replace(/^ws/, "http"), lkKey, lkSecret);
        const missing = (e: unknown) => /not.?found|does not exist|404/i.test(String((e as Error)?.message ?? e));
        try {
          if (action === "end") {
            await svc.deleteRoom(room);
            // A join pass issued in the last minute still works at the provider and can bring the room back.
            // Keep removing it for as long as such a pass can exist, so a rejoin lasts seconds, not until the next check.
            sweepClosedRoom(svc, room);
          } else {
            const connected = await svc.listParticipants(room);
            const of = (uid: string) => connected.filter((p) => p.identity === uid || p.identity.startsWith(`${uid}~`));
            const setPublish = async (uid: string, publish: boolean, micOnly: boolean) => {
              for (const p of of(uid)) {
                await svc.updateParticipant(room, p.identity, undefined, {
                  canSubscribe: true,
                  canPublishData: true,
                  canPublish: publish,
                  canPublishSources: publish && micOnly ? [TrackSource.MICROPHONE] : [],
                });
              }
            };
            const uid = String(result.user_id);
            if (action === "revoke") {
              for (const p of of(uid)) await svc.removeParticipant(room, p.identity);
            } else if (action === "admit") {
              await setPublish(uid, true, result.kind === "call_in");
            } else if (action === "screen") {
              for (const d of (result.demoted as string[] | undefined) ?? []) await setPublish(d, false, false);
              await setPublish(uid, true, true);
            } else if (action === "unscreen" && result.status !== "active") {
              await setPublish(uid, false, false);
            }
          }
        } catch (e) {
          // A room nobody has joined yet has nothing to change.
          if (!missing(e)) applied = false;
        }
      }
    }
    // Keep the room closing until the expiry worker confirms the old join passes have expired.
    // The worker retries disconnect and only settles after the quarantine window.
    return reply(200, { ok: true, status: result.status ?? null, kind: result.kind ?? null, applied, expires_at:budget?.expires_at ?? null });
  } catch {
    return reply(503, { ok: false, reason: "unavailable" });
  }
});
