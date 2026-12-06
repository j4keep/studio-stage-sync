// Decides what a signed-in account may do in a live room. The room name selects the record that owns the room;
// the caller never chooses its own identity, and publish rights never exceed what that record supports.
// Rooms whose stage approval only exists in the browser (see STAGE_DOOR below) are documented, not guessed.

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const ROOM_NAME = /^[a-zA-Z0-9_-]{1,128}$/;

export type RoomClass =
  | { kind: "battle"; id: string }
  | { kind: "game"; id: string }
  | { kind: "chat-call"; id: string }
  | { kind: "job-interview"; id: string }
  | { kind: "yajtv" }
  | { kind: "circle-live" }
  | { kind: "meet-stage"; hostId: string }
  | { kind: "radio"; stationId: string }
  | { kind: "malformed" }
  | { kind: "legacy" };

const ID_ROOMS: Array<[prefix: string, kind: "battle" | "game" | "chat-call" | "job-interview"]> = [
  ["battle-", "battle"], ["game-", "game"], ["chat-call-", "chat-call"], ["job-interview-", "job-interview"],
];
const UUID_ONLY = new RegExp(`^${UUID}$`);
const RADIO = new RegExp(`^radio-(${UUID})-${UUID}$`);
const MEET = new RegExp(`^meet_stage_(${UUID})$`);

export function validRoomName(raw: unknown): raw is string {
  return typeof raw === "string" && ROOM_NAME.test(raw);
}

/** Maps a room name to the kind of record that owns it. A reserved prefix with a bad id is refused, never treated as legacy. */
export function classifyRoom(room: string): RoomClass {
  for (const [prefix, kind] of ID_ROOMS) {
    if (room.startsWith(prefix)) {
      const id = room.slice(prefix.length);
      return UUID_ONLY.test(id) ? { kind, id } : { kind: "malformed" };
    }
  }
  if (room.startsWith("radio-")) {
    const m = RADIO.exec(room);
    return m ? { kind: "radio", stationId: m[1] } : { kind: "malformed" };
  }
  if (room.startsWith("meet_stage_")) {
    const m = MEET.exec(room);
    return m ? { kind: "meet-stage", hostId: m[1] } : { kind: "malformed" };
  }
  if (room.startsWith("yajtv_")) return { kind: "yajtv" };
  if (/^(circle_|cexcl_|cexclinv_|user_)/.test(room)) return { kind: "circle-live" };
  return { kind: "legacy" };
}

export type LiveLookups = {
  battle: (id: string) => Promise<{ challenger_id: string | null; opponent_id: string | null } | null>;
  game: (id: string, userId: string) => Promise<{ host_user_id: string; is_live: boolean; isPlayer: boolean } | null>;
  isConversationMember: (id: string, userId: string) => Promise<boolean>;
  interview: (applicationId: string) => Promise<{ applicant_id: string | null; employer_id: string | null; status: string; applicant_accepted: boolean; invitation: unknown } | null>;
  yajtv: (room: string) => Promise<{ host_user_id: string; status: string } | null>;
  /** Must read with the caller's own access, so a session the caller may not see comes back as null. */
  circleLive: (room: string) => Promise<{ host_user_id: string; status: string } | null>;
  station: (id: string) => Promise<{ owner_user_id: string; is_public: boolean } | null>;
  /** Server-owned stage record of a radio or podcast room, with the caller's own pass. Only read when stage enforcement is on. */
  stage: (room: string, userId: string) => Promise<StageState | null>;
};
export type StageState = {
  host_user_id: string;
  status: string;
  grant: { kind: string; status: string } | null;
};

export const STAGE_ENV = "LIVE_STAGE_ENFORCE";
/** Stage enforcement is off unless the secret is exactly "on". */
export function stageEnforced(raw: string | undefined | null): boolean {
  return raw === "on";
}

export type LiveRole = "host" | "participant" | "viewer" | "unverified";
export type LiveDecision =
  | {
    allow: true;
    canPublish: boolean;
    role: LiveRole;
    /** False when publish rights could not be tied to a server record and follow the request as before. */
    publishVerified: boolean;
    /** Publishing is limited to the microphone (audio-only call-ins and callers being screened). */
    micOnly?: boolean;
    /** Maximum time to use the token to join; does not disconnect existing participants. */
    ttlSeconds?: number;
  }
  | { allow: false; status: number; code: string; error: string };

const deny = (code: string, error: string, status = 403): LiveDecision => ({ allow: false, status, code, error });
const NOT_FOUND = deny("room_not_found", "This live room is not available.", 404);

/**
 * Rooms where a host admits people to the stage. Circle lives and Meet stages still decide that in the browser only.
 * Radio and podcast rooms have server records (live_stage_sessions / live_stage_grants, written by the live-stage
 * function); they decide publish rights once stage enforcement is on, and until then the request is followed as before.
 */
export const STAGE_DOOR: ReadonlyArray<RoomClass["kind"]> = ["circle-live", "meet-stage", "radio", "legacy"];

export async function decideLiveAccess(
  room: string,
  userId: string,
  wantsPublish: boolean,
  lookups: LiveLookups,
  opts: { enforceStage?: boolean; nowMs?: number } = {},
): Promise<LiveDecision> {
  const cls = classifyRoom(room);
  switch (cls.kind) {
    case "malformed":
      return deny("invalid_room", "This live room name is not valid.", 400);
    case "battle": {
      const b = await lookups.battle(cls.id);
      if (!b) return NOT_FOUND;
      const competitor = userId === b.challenger_id || userId === b.opponent_id;
      return { allow: true, canPublish: competitor && wantsPublish, role: competitor ? "participant" : "viewer", publishVerified: true };
    }
    case "game": {
      const g = await lookups.game(cls.id, userId);
      if (!g) return NOT_FOUND;
      const player = g.isPlayer || g.host_user_id === userId;
      if (!player && !g.is_live) return deny("not_participant", "Only players can join this game's voice chat.");
      return { allow: true, canPublish: player && wantsPublish, role: player ? "participant" : "viewer", publishVerified: true };
    }
    case "chat-call": {
      if (!(await lookups.isConversationMember(cls.id, userId))) return deny("not_participant", "You are not part of this conversation.");
      return { allow: true, canPublish: wantsPublish, role: "participant", publishVerified: true };
    }
    case "job-interview": {
      const i = await lookups.interview(cls.id);
      if (!i || (userId !== i.applicant_id && userId !== i.employer_id)) return deny("not_participant", "You are not part of this interview.");
      const invite = i.invitation as { room?: unknown; at?: unknown; join_deadline?: unknown; call_kind?: unknown } | null;
      const now = opts.nowMs ?? Date.now();
      const at = typeof invite?.at === "string" ? Date.parse(invite.at) : NaN;
      const deadline = typeof invite?.join_deadline === "string" ? Date.parse(invite.join_deadline) : NaN;
      if (i.status !== "interview" || invite?.room !== room || !Number.isFinite(at) ||
          !Number.isFinite(deadline) || deadline <= at || deadline - now < 1000 ||
          (invite.call_kind !== "audio" && invite.call_kind !== "video"))
        return deny("interview_unavailable", "This interview is no longer available.");
      if (userId !== i.employer_id && i.applicant_accepted !== true)
        return deny("interview_not_accepted", "Accept the interview invitation first.");
      return { allow: true, canPublish: wantsPublish, role: "participant", publishVerified: true,
        micOnly: invite.call_kind === "audio", ttlSeconds: Math.min(240, Math.floor((deadline-now)/1000)) };
    }
    case "yajtv": {
      const s = await lookups.yajtv(room);
      if (!s) return NOT_FOUND;
      if (s.host_user_id === userId) return { allow: true, canPublish: wantsPublish, role: "host", publishVerified: true };
      if (s.status !== "live") return deny("live_ended", "This live has ended.");
      return { allow: true, canPublish: false, role: "viewer", publishVerified: true };
    }
    case "circle-live": {
      const s = await lookups.circleLive(room);
      if (!s) return NOT_FOUND;
      if (s.host_user_id === userId) return { allow: true, canPublish: wantsPublish, role: "host", publishVerified: true };
      if (s.status !== "live") return deny("live_ended", "This live has ended.");
      return { allow: true, canPublish: wantsPublish, role: "unverified", publishVerified: false };
    }
    case "meet-stage": {
      if (cls.hostId === userId) return { allow: true, canPublish: wantsPublish, role: "host", publishVerified: true };
      return { allow: true, canPublish: wantsPublish, role: "unverified", publishVerified: false };
    }
    case "radio": {
      const s = await lookups.station(cls.stationId);
      if (!s) return NOT_FOUND;
      if (s.owner_user_id === userId) return { allow: true, canPublish: wantsPublish, role: "host", publishVerified: true };
      if (!s.is_public) return deny("private_station", "This station is private.");
      if (!opts.enforceStage) return { allow: true, canPublish: wantsPublish, role: "unverified", publishVerified: false };
      return fromStage(await lookups.stage(room, userId), userId, wantsPublish, false);
    }
    case "legacy": {
      if (!opts.enforceStage) return { allow: true, canPublish: wantsPublish, role: "unverified", publishVerified: false };
      return fromStage(await lookups.stage(room, userId), userId, wantsPublish, true);
    }
  }
}

/** Publish rights from the server-owned stage record: host, admitted guest, audio-only caller, or audience. */
function fromStage(st: StageState | null, userId: string, wantsPublish: boolean, hostFromRecord: boolean): LiveDecision {
  if (st && hostFromRecord && st.host_user_id === userId) {
    return { allow: true, canPublish: wantsPublish, role: "host", publishVerified: true };
  }
  if (st && st.status !== "live") return deny("live_ended", "This live has ended.");
  const g = st?.grant ?? null;
  if (g?.status === "active" && g.kind === "guest") {
    return { allow: true, canPublish: wantsPublish, role: "participant", publishVerified: true };
  }
  if ((g?.status === "active" && g.kind === "call_in") || g?.status === "screening") {
    return { allow: true, canPublish: wantsPublish, role: "participant", publishVerified: true, micOnly: true };
  }
  return { allow: true, canPublish: false, role: "viewer", publishVerified: true };
}

/**
 * The identity always starts with the verified account id. A caller that asks for a different one (a second
 * device listening to its own broadcast) gets a per-device suffix, so it can never equal another account's id.
 */
export async function deriveIdentity(userId: string, requested: unknown): Promise<string> {
  if (typeof requested !== "string" || requested === "" || requested === userId) return userId;
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(requested));
  const hex = Array.from(new Uint8Array(digest).slice(0, 6)).map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${userId}~${hex}`;
}
