import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { classifyRoom, decideLiveAccess, deriveIdentity, type LiveLookups, type StageState, stageEnforced, validRoomName } from "../_shared/livekit-access.ts";

const ME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const THIRD = "33333333-3333-4333-8333-333333333333";
const ID = "44444444-4444-4444-8444-444444444444";

const boom = () => Promise.reject(new Error("lookup should not run"));
const base: LiveLookups = {
  battle: boom, game: boom, isConversationMember: boom, interview: boom, yajtv: boom, circleLive: boom, station: boom, stage: boom,
};
const decide = (room: string, user: string, publish: boolean, l: Partial<LiveLookups>) =>
  decideLiveAccess(room, user, publish, { ...base, ...l });

Deno.test("every room name the app builds maps to its owning record", () => {
  assertEquals(classifyRoom(`battle-${ID}`), { kind: "battle", id: ID });
  assertEquals(classifyRoom(`game-${ID}`), { kind: "game", id: ID });
  assertEquals(classifyRoom(`chat-call-${ID}`), { kind: "chat-call", id: ID });
  assertEquals(classifyRoom(`job-interview-${ID}`), { kind: "job-interview", id: ID });
  assertEquals(classifyRoom(`radio-${ID}-${ME}`), { kind: "radio", stationId: ID });
  assertEquals(classifyRoom(`meet_stage_${ME}`), { kind: "meet-stage", hostId: ME });
  assertEquals(classifyRoom(`yajtv_${ME.replace(/-/g, "")}_1700000000000`).kind, "yajtv");
  for (const r of [`circle_${ID.replace(/-/g, "")}_1`, `cexcl_${ID.replace(/-/g, "")}_1`, "cexclinv_abc123", `user_${ME.replace(/-/g, "")}_1`]) {
    assertEquals(classifyRoom(r).kind, "circle-live");
  }
  assertEquals(classifyRoom("pod_lx1abc9k2f").kind, "legacy");
});

Deno.test("a reserved prefix with a bad id is refused instead of treated as an open room", async () => {
  for (const r of ["battle-", "battle-123", `game-${ID}x`, "chat-call-all", `radio-${ID}`, "meet_stage_me", `job-interview-${ID}-2`]) {
    assertEquals(classifyRoom(r).kind, "malformed", r);
    const d = await decide(r, ME, true, {});
    assert(!d.allow && d.status === 400);
  }
  for (const bad of ["", "a b", "room/../x", "x".repeat(129), 42, null]) assertEquals(validRoomName(bad), false);
});

Deno.test("identity always starts with the verified account and can never equal another account", async () => {
  assertEquals(await deriveIdentity(ME, undefined), ME);
  assertEquals(await deriveIdentity(ME, ME), ME);
  const spoof = await deriveIdentity(ME, OTHER);
  assert(spoof.startsWith(`${ME}~`) && spoof !== OTHER);
  const device = await deriveIdentity(ME, "yaj-radio-viewer-abc");
  assert(device.startsWith(`${ME}~`));
  assertEquals(device, await deriveIdentity(ME, "yaj-radio-viewer-abc"), "stable for one device");
  assert(device !== await deriveIdentity(ME, "yaj-radio-viewer-def"), "distinct across devices");
});

Deno.test("battle: only the two competitors can publish, everyone else watches", async () => {
  const battle = () => Promise.resolve({ challenger_id: ME, opponent_id: OTHER });
  for (const who of [ME, OTHER]) {
    const d = await decide(`battle-${ID}`, who, true, { battle });
    assert(d.allow && d.canPublish && d.role === "participant");
  }
  const viewer = await decide(`battle-${ID}`, THIRD, true, { battle });
  assert(viewer.allow && !viewer.canPublish && viewer.role === "viewer");
  const quiet = await decide(`battle-${ID}`, ME, false, { battle });
  assert(quiet.allow && !quiet.canPublish);
  const missing = await decide(`battle-${ID}`, ME, true, { battle: () => Promise.resolve(null) });
  assert(!missing.allow && missing.status === 404);
});

Deno.test("game voice: players talk, spectators only listen and only while the game is live", async () => {
  const g = (isPlayer: boolean, is_live: boolean) => () => Promise.resolve({ host_user_id: OTHER, is_live, isPlayer });
  const player = await decide(`game-${ID}`, ME, true, { game: g(true, false) });
  assert(player.allow && player.canPublish);
  const host = await decide(`game-${ID}`, OTHER, true, { game: g(false, false) });
  assert(host.allow && host.canPublish);
  const spectator = await decide(`game-${ID}`, ME, true, { game: g(false, true) });
  assert(spectator.allow && !spectator.canPublish);
  const outsider = await decide(`game-${ID}`, ME, false, { game: g(false, false) });
  assert(!outsider.allow && outsider.status === 403);
});

Deno.test("private calls and interviews refuse anyone who is not part of them", async () => {
  const stranger = await decide(`chat-call-${ID}`, ME, true, { isConversationMember: () => Promise.resolve(false) });
  assert(!stranger.allow && stranger.status === 403);
  const member = await decide(`chat-call-${ID}`, ME, true, { isConversationMember: () => Promise.resolve(true) });
  assert(member.allow && member.canPublish);

  const interview = () => Promise.resolve({ applicant_id: ME, employer_id: OTHER, status: "interview", applicant_accepted: true, invitation: { room: `job-interview-${ID}`, at: "2099-01-01T12:00:00Z", join_deadline: "2099-01-01T13:00:00Z", call_kind: "video" } });
  for (const who of [ME, OTHER]) assert((await decide(`job-interview-${ID}`, who, true, { interview })).allow);
  const third = await decide(`job-interview-${ID}`, THIRD, false, { interview });
  assert(!third.allow && third.status === 403);
  const none = await decide(`job-interview-${ID}`, ME, true, { interview: () => Promise.resolve(null) });
  assert(!none.allow);
});

Deno.test("YAJ TV: only the host publishes; viewers watch while it is live", async () => {
  const room = `yajtv_${OTHER.replace(/-/g, "")}_1`;
  const live = () => Promise.resolve({ host_user_id: OTHER, status: "live" });
  const host = await decide(room, OTHER, true, { yajtv: live });
  assert(host.allow && host.canPublish && host.role === "host");
  const viewer = await decide(room, ME, true, { yajtv: live });
  assert(viewer.allow && !viewer.canPublish);
  const late = await decide(room, ME, false, { yajtv: () => Promise.resolve({ host_user_id: OTHER, status: "ended" }) });
  assert(!late.allow);
  const fake = await decide(`yajtv_${ME.replace(/-/g, "")}_1`, ME, true, { yajtv: () => Promise.resolve(null) });
  assert(!fake.allow && fake.status === 404, "naming a room after yourself does not make you its host");
});

Deno.test("circle live: unseen sessions are refused; the host is the recorded host", async () => {
  const hidden = await decide("circle_abc_1", ME, true, { circleLive: () => Promise.resolve(null) });
  assert(!hidden.allow && hidden.status === 404);
  const live = () => Promise.resolve({ host_user_id: OTHER, status: "live" });
  const host = await decide("circle_abc_1", OTHER, true, { circleLive: live });
  assert(host.allow && host.role === "host" && host.publishVerified);
  const member = await decide("circle_abc_1", ME, true, { circleLive: live });
  assert(member.allow && member.canPublish && !member.publishVerified, "stage approval is browser-only: reported as unverified");
  const watching = await decide("circle_abc_1", ME, false, { circleLive: live });
  assert(watching.allow && !watching.canPublish);
  const ended = await decide("user_abc_1", ME, true, { circleLive: () => Promise.resolve({ host_user_id: OTHER, status: "ended" }) });
  assert(!ended.allow);
});

Deno.test("radio: the station owner is the host; listeners keep listening; private stations stay private", async () => {
  const room = `radio-${ID}-${THIRD}`;
  const pub = () => Promise.resolve({ owner_user_id: OTHER, is_public: true });
  const owner = await decide(room, OTHER, true, { station: pub });
  assert(owner.allow && owner.canPublish && owner.role === "host");
  const listener = await decide(room, ME, false, { station: pub });
  assert(listener.allow && !listener.canPublish);
  const caller = await decide(room, ME, true, { station: pub });
  assert(caller.allow && caller.canPublish && !caller.publishVerified);
  const priv = await decide(room, ME, false, { station: () => Promise.resolve({ owner_user_id: OTHER, is_public: false }) });
  assert(!priv.allow && priv.status === 403);
  const gone = await decide(room, ME, false, { station: () => Promise.resolve(null) });
  assert(!gone.allow && gone.status === 404);
});

Deno.test("Meet stage and local podcast rooms keep working and are reported as unverified", async () => {
  const host = await decide(`meet_stage_${ME}`, ME, true, {});
  assert(host.allow && host.role === "host");
  const guest = await decide(`meet_stage_${ME}`, OTHER, true, {});
  assert(guest.allow && guest.role === "unverified" && !guest.publishVerified);
  const pod = await decide("pod_lx1abc9k2f", ME, true, {});
  assert(pod.allow && pod.canPublish && !pod.publishVerified);
});

Deno.test("stage enforcement is off unless the switch is exactly on", () => {
  for (const v of [undefined, null, "", "true", "1", "ON", "off", " on"]) assertEquals(stageEnforced(v), false);
  assertEquals(stageEnforced("on"), true);
});

const enforce = { enforceStage: true };
const stageOf = (grant: StageState["grant"], status = "live", host = OTHER) => () => Promise.resolve({ host_user_id: host, status, grant });
const pub = () => Promise.resolve({ owner_user_id: OTHER, is_public: true });

Deno.test("enforced radio: audience subscribes only, guests publish, callers are microphone-only", async () => {
  const room = `radio-${ID}-${THIRD}`;
  const run = (stage: LiveLookups["stage"], user = ME, publish = true) =>
    decideLiveAccess(room, user, publish, { ...base, station: pub, stage }, enforce);

  const owner = await run(boom, OTHER);
  assert(owner.allow && owner.canPublish && owner.role === "host", "the station owner hosts without any pass");
  for (const stage of [() => Promise.resolve(null), stageOf(null), stageOf({ kind: "guest", status: "requested" }),
    stageOf({ kind: "guest", status: "declined" }), stageOf({ kind: "guest", status: "revoked" }), stageOf({ kind: "call_in", status: "revoked" })]) {
    const d = await run(stage);
    assert(d.allow && !d.canPublish && d.role === "viewer" && d.publishVerified, "no active pass means listen only");
  }
  const guest = await run(stageOf({ kind: "guest", status: "active" }));
  assert(guest.allow && guest.canPublish && !guest.micOnly && guest.role === "participant");
  const caller = await run(stageOf({ kind: "call_in", status: "active" }));
  assert(caller.allow && caller.canPublish && caller.micOnly === true);
  const screened = await run(stageOf({ kind: "call_in", status: "screening" }));
  assert(screened.allow && screened.canPublish && screened.micOnly === true);
  const quiet = await run(stageOf({ kind: "guest", status: "active" }), ME, false);
  assert(quiet.allow && !quiet.canPublish);
  const ended = await run(stageOf({ kind: "guest", status: "active" }, "ended"));
  assert(!ended.allow && ended.status === 403, "an ended broadcast admits nobody but its host");
  const claimed = await run(stageOf(null, "live", ME));
  assert(claimed.allow && !claimed.canPublish, "a stage record cannot make a non-owner the host of a station room");
});

Deno.test("enforced podcast room: the account that opened it hosts; nobody publishes without a record", async () => {
  const run = (stage: LiveLookups["stage"], user = ME) => decideLiveAccess("pod_lx1abc9k2f", user, true, { ...base, stage }, enforce);
  const unopened = await run(() => Promise.resolve(null));
  assert(unopened.allow && !unopened.canPublish && unopened.role === "viewer");
  const host = await run(stageOf(null, "live", ME));
  assert(host.allow && host.canPublish && host.role === "host");
  const hostAfterEnd = await run(stageOf(null, "ended", ME));
  assert(hostAfterEnd.allow && hostAfterEnd.role === "host");
  const stranger = await run(stageOf(null));
  assert(stranger.allow && !stranger.canPublish);
  const guest = await run(stageOf({ kind: "guest", status: "active" }));
  assert(guest.allow && guest.canPublish && !guest.micOnly);
  const late = await run(stageOf({ kind: "guest", status: "active" }, "ended"));
  assert(!late.allow);
});

Deno.test("enforcement leaves every other room type untouched", async () => {
  const battle = () => Promise.resolve({ challenger_id: ME, opponent_id: OTHER });
  const d = await decideLiveAccess(`battle-${ID}`, ME, true, { ...base, battle }, enforce);
  assert(d.allow && d.canPublish);
  const meet = await decideLiveAccess(`meet_stage_${ME}`, OTHER, true, base, enforce);
  assert(meet.allow && meet.canPublish && !meet.publishVerified);
});

Deno.test("interview join checks status, acceptance, invitation, deadline and audio-only rights", async () => {
  const room = `job-interview-${ID}`;
  const nowMs = Date.parse("2026-12-05T12:00:00Z");
  const invitation = { room, at: "2026-12-05T12:00:00Z", join_deadline: "2026-12-05T12:02:00Z", call_kind: "audio" };
  const row = { applicant_id: ME, employer_id: OTHER, status: "interview", applicant_accepted: true, invitation };
  const check = (patch: Partial<typeof row>, user = ME) => decideLiveAccess(room, user, true, { ...base, interview: async () => ({...row,...patch}) }, {nowMs});
  const allowed = await check({});
  assert(allowed.allow && allowed.micOnly && allowed.ttlSeconds === 120);
  assert(!(await check({applicant_accepted:false})).allow);
  assert((await check({applicant_accepted:false}, OTHER)).allow);
  for (const status of ["withdrawn","rejected","hired","reviewing"]) assert(!(await check({status})).allow);
  for (const change of [{room:"wrong"},{join_deadline:"2026-12-05T12:00:00Z"},{join_deadline:"invalid"},{call_kind:"unknown"}])
    assert(!(await check({invitation:{...invitation,...change}})).allow);
});
