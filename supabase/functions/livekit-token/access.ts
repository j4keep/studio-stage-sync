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
  interview: (applicationId: string) => Promise<{ applicant_id: string | null; employer_id: string | null } | null>;
  yajtv: (room: string) => Promise<{ host_user_id: string; status: string } | null>;
  /** Must read with the caller's own access, so a session the caller may not see comes back as null. */
  circleLive: (room: string) => Promise<{ host_user_id: string; status: string } | null>;
  station: (id: string) => Promise<{ owner_user_id: string; is_public: boolean } | null>;
};

export type LiveRole = "host" | "participant" | "viewer" | "unverified";
export type LiveDecision =
  | {
    allow: true;
    canPublish: boolean;
    role: LiveRole;
    /** False when publish rights could not be tied to a server record and follow the request as before. */
    publishVerified: boolean;
  }
  | { allow: false; status: number; code: string; error: string };

const deny = (code: string, error: string, status = 403): LiveDecision => ({ allow: false, status, code, error });
const NOT_FOUND = deny("room_not_found", "This live room is not available.", 404);

/**
 * Rooms where a host admits people to the stage from the browser only (no server record of the approval):
 * circle lives, Meet stages, radio stations and local podcast sessions. Their non-host publish right stays
 * as requested; everything else about them (identity, host, visibility) is derived here.
 */
export const STAGE_DOOR: ReadonlyArray<RoomClass["kind"]> = ["circle-live", "meet-stage", "radio", "legacy"];

export async function decideLiveAccess(
  room: string,
  userId: string,
  wantsPublish: boolean,
  lookups: LiveLookups,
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
      return { allow: true, canPublish: wantsPublish, role: "participant", publishVerified: true };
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
      return { allow: true, canPublish: wantsPublish, role: "unverified", publishVerified: false };
    }
    case "legacy":
      return { allow: true, canPublish: wantsPublish, role: "unverified", publishVerified: false };
  }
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
