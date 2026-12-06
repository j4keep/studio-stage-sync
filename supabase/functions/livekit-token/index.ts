// Mints a LiveKit join token for a signed-in account.
// POST { room: string, identity?: string, name?: string, canPublish?: boolean }
// -> { token, url, identity, name, role, canPublish }
// Identity and publish rights are derived in ../_shared/livekit-access.ts from the record that owns the room.
// The token lifetime only bounds how late a token can be used to join; it is not a broadcast-length limit.

import { AccessToken, TrackSource } from "npm:livekit-server-sdk@2.9.0";
import { createClient } from "npm:@supabase/supabase-js@2";
import { classifyRoom, decideLiveAccess, deriveIdentity, type LiveLookups, STAGE_ENV, stageEnforced, validRoomName } from "../_shared/livekit-access.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const reply = (status: number, body: Record<string, unknown>) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const apiKey = Deno.env.get("LIVEKIT_API_KEY");
    const apiSecret = Deno.env.get("LIVEKIT_API_SECRET");
    const url = Deno.env.get("LIVEKIT_URL");
    if (!apiKey || !apiSecret || !url) return reply(500, { error: "LiveKit not configured" });

    const jwt = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (!jwt) return reply(401, { error: "Missing auth" });

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const asUser = createClient(supabaseUrl, Deno.env.get("SUPABASE_ANON_KEY")!, {
      global: { headers: { Authorization: `Bearer ${jwt}` } },
    });
    const { data: userData, error: userErr } = await asUser.auth.getUser(jwt);
    if (userErr || !userData?.user) return reply(401, { error: "Invalid auth" });
    const user = userData.user;

    const body = await req.json().catch(() => ({}));
    const room = typeof body?.room === "string" ? body.room.trim() : "";
    if (!validRoomName(room)) return reply(400, { error: "Invalid room" });

    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (!serviceKey) return reply(503, { error: "Live rooms are temporarily unavailable." });
    const admin = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } });
    // A failed lookup must refuse the request, never fall through to "not found means allowed".
    const one = async <T>(q: PromiseLike<{ data: T | null; error: unknown }>): Promise<T | null> => {
      const { data, error } = await q;
      if (error) throw new Error("lookup_failed");
      return data;
    };
    const lookups: LiveLookups = {
      battle: (id) => one(admin.from("battles").select("challenger_id, opponent_id").eq("id", id).maybeSingle()),
      game: async (id, userId) => {
        const g = await one(admin.from("games").select("host_user_id, is_live").eq("id", id).maybeSingle());
        if (!g) return null;
        const p = await one(admin.from("game_players").select("id").eq("game_id", id).eq("user_id", userId).limit(1).maybeSingle());
        return { host_user_id: g.host_user_id, is_live: g.is_live === true, isPlayer: !!p };
      },
      isConversationMember: async (id, userId) =>
        !!(await one(admin.from("conversation_participants").select("id").eq("conversation_id", id).eq("user_id", userId).limit(1).maybeSingle())),
      interview: async (applicationId) => {
        const a = await one(admin.from("job_applications").select("applicant_id, job_id, status, applicant_accepted, references_json").eq("id", applicationId).maybeSingle());
        if (!a) return null;
        const j = await one(admin.from("job_listings").select("employer_id").eq("id", a.job_id).maybeSingle());
        if (!j) return null;
        return { applicant_id: a.applicant_id, employer_id: j.employer_id, status: a.status,
          applicant_accepted: a.applicant_accepted === true, invitation: a.references_json?.yaj_interview ?? null };
      },
      yajtv: (r) =>
        one(admin.from("yajtv_live_sessions").select("host_user_id, status").eq("room", r).order("started_at", { ascending: false }).limit(1).maybeSingle()),
      circleLive: (r) =>
        one(asUser.from("circle_live_sessions").select("host_user_id, status").eq("room", r).order("started_at", { ascending: false }).limit(1).maybeSingle()),
      station: (id) => one(admin.from("radio_stations").select("owner_user_id, is_public").eq("id", id).maybeSingle()),
      stage: async (r, userId) => {
        const s = await one(admin.from("live_stage_sessions").select("host_user_id, status").eq("room", r).maybeSingle());
        if (!s) return null;
        const g = await one(admin.from("live_stage_grants").select("kind, status").eq("room", r).eq("user_id", userId).maybeSingle());
        return { host_user_id: s.host_user_id, status: s.status, grant: g };
      },
    };

    let decision;
    try {
      decision = await decideLiveAccess(room, user.id, body?.canPublish !== false, lookups, {
        enforceStage: stageEnforced(Deno.env.get(STAGE_ENV)),
      });
    } catch {
      return reply(503, { error: "Live rooms are temporarily unavailable." });
    }
    if (!decision.allow) return reply(decision.status, { error: decision.error, code: decision.code });

    let budgetExpiry: number | null = null;
    {
      // A room on the hosting ledger only admits people while its reservation is open, and with a 60-second pass.
      // With the setting on, every broadcast room must be on the ledger; with it off, only rooms that were opened
      // on the ledger (an account under a test override) are held to it, so other rooms behave as before.
      const kind=classifyRoom(room).kind;
      if(kind==="radio" || kind==="circle-live" || kind==="meet-stage" || (kind==="legacy" && room.startsWith("pod_"))) {
        const required=Deno.env.get("LIVE_HOST_ALLOWANCE_ENFORCE") === "on";
        const rows=await one(admin.from("broadcast_host_sessions").select("expires_at,closing_at,ended_at").eq("room",room).order("started_at",{ascending:false}).limit(1));
        const last=(rows as Array<{expires_at:string;closing_at:string|null;ended_at:string|null}>|null)?.[0] ?? null;
        if(required || last) {
          budgetExpiry=Date.parse(last?.expires_at ?? "");
          if(!last || last.ended_at || last.closing_at || !Number.isFinite(budgetExpiry) || budgetExpiry-Date.now()<1000)
            return reply(403,{error:"Broadcast is not active or hosting allowance expired.",code:"hosting_allowance_exhausted"});
        }
      }
    }
    const identity = await deriveIdentity(user.id, body?.identity);
    const displayName = String(
      body?.name ?? user.user_metadata?.display_name ?? user.email?.split("@")[0] ?? "Guest",
    ).slice(0, 64);

    const at = new AccessToken(apiKey, apiSecret, {
      identity,
      name: displayName,
      ttl: Math.min(decision.ttlSeconds ?? 60 * 60 * 4, budgetExpiry===null?14400:Math.min(60,Math.max(1,Math.floor((budgetExpiry-Date.now())/1000)))),
      metadata: JSON.stringify({ uid: user.id, role: decision.role }),
    });
    at.addGrant({
      roomJoin: true,
      room,
      canPublish: decision.canPublish,
      ...(decision.canPublish && decision.micOnly ? { canPublishSources: [TrackSource.MICROPHONE] } : {}),
      canSubscribe: true,
      canPublishData: true,
    });
    const token = await at.toJwt();

    return reply(200, { token, url, identity, name: displayName, role: decision.role, canPublish: decision.canPublish, micOnly: decision.micOnly === true });
  } catch (e) {
    return reply(500, { error: String((e as Error)?.message ?? e) });
  }
});
