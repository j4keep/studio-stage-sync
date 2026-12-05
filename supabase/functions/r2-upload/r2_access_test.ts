import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { classifyR2Key, decideR2Mutation, requireR2User, validateR2Key } from "../_shared/r2-access.ts";
import { allowanceEnforced } from "../_shared/storage-allowance.ts";

const ME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const EPISODE = "33333333-3333-4333-8333-333333333333";
const none = { episodeHost: () => Promise.resolve(null), isAdmin: () => Promise.resolve(false) };
const cors = { "Access-Control-Allow-Origin": "*" };
const opts = { sanitizeOps: false, sanitizeResources: false };

Deno.test("traversal and ambiguous keys are rejected", () => {
  for (const bad of [
    "", " ", `${ME}/songs/../x.mp3`, `${ME}/./x.mp3`, `../${ME}/x.mp3`, `/${ME}/x.mp3`, `${ME}/songs/`, `${ME}//x.mp3`,
    `${ME}/songs/%2e%2e/x.mp3`, `${ME}/songs/a%2Fb.mp3`, `${ME}\\songs\\x.mp3`, `${ME}/songs/x.mp3?versionId=1`,
    `${ME}/songs/x#1.mp3`, `${ME}/songs/x\n.mp3`, ` ${ME}/songs/x.mp3`, `${ME}/songs/x.mp3 `, "a/".repeat(400) + "x", 42, null,
  ]) {
    assertEquals(validateR2Key(bad).ok, false, `should reject ${JSON.stringify(bad)}`);
  }
  assert(validateR2Key(`${ME}/songs/1700000000000-My Song (final) é.mp3`).ok);
});

Deno.test("every key format the app writes maps to its owner", () => {
  for (const key of [
    `${ME}/songs/1-a.mp3`, `${ME}/videos/1-a.mp4`, `${ME}/podcasts/1-a.mp3`, `${ME}/tv/1-a.mp4`, `${ME}/tv-thumb/1-a.jpg`,
    `${ME}/podcast-covers/1-a.jpg`, `${ME}/book-covers/1-a.png`, `${ME}/book-pages/1-a.png`, `${ME}/sound-library/1-a.wav`,
    `battles/${ME}/1.mp3`, `battles/photos/${ME}/1.jpg`, `battles/covers/${ME}/1.jpg`, `battles/replays/${ME}/1.webm`,
    `radio-stations/${ME}/cover.jpg`, `radio-stations/${ME}/${EPISODE}/audio/1.mp3`, `legal/${ME}/1-doc.pdf`,
    `meet/${ME}/1.jpg`, `marketplace/${ME}/1.jpg`, `deals/${ME}/1.jpg`, `deals-verify/${ME}/1.pdf`,
  ]) {
    assertEquals(classifyR2Key(key), { kind: "owner", ownerId: ME }, key);
  }
  assertEquals(classifyR2Key(`podcast/${EPISODE}/upload-x/000000.webm`), { kind: "podcast-episode", episodeId: EPISODE });
  assertEquals(classifyR2Key("news-covers/1-a.jpg"), { kind: "shared-create-only" });
  for (const key of ["x.mp3", "songs/x.mp3", `battles/other/${ME}/x.mp3`, "AAAAAAAA-1111-4111-8111-111111111111/songs/x.mp3", `${ME}`, "news-covers/a/b.jpg", `legal/${ME}`]) {
    assertEquals(classifyR2Key(key).kind, "unknown", key);
  }
});

Deno.test("an account can change its own files and no one else's", async () => {
  for (const action of ["upload", "presign", "delete"] as const) {
    assertEquals((await decideR2Mutation(action, `${ME}/songs/a.mp3`, ME, none)).allow, true);
    assertEquals((await decideR2Mutation(action, `${OTHER}/songs/a.mp3`, ME, none)).allow, false);
    assertEquals((await decideR2Mutation(action, `legal/${OTHER}/a.pdf`, ME, none)).allow, false);
    assertEquals((await decideR2Mutation(action, `battles/covers/${OTHER}/a.jpg`, ME, none)).allow, false);
    assertEquals((await decideR2Mutation(action, "legacy/a.mp3", ME, none)).allow, false);
  }
});

Deno.test("podcast recordings follow the episode host record", async () => {
  const key = `podcast/${EPISODE}/upload-x/000000.webm`;
  const host = (id: string | null) => ({ ...none, episodeHost: () => Promise.resolve(id) });
  assertEquals((await decideR2Mutation("upload", key, ME, host(ME))).allow, true);
  assertEquals((await decideR2Mutation("upload", key, ME, host(OTHER))).allow, false);
  assertEquals((await decideR2Mutation("delete", key, ME, host(null))).allow, false);
});

Deno.test("admins may delete sound-library files only; shared covers are create-only", async () => {
  const admin = { ...none, isAdmin: () => Promise.resolve(true) };
  assertEquals((await decideR2Mutation("delete", `${OTHER}/sound-library/a.wav`, ME, admin)).allow, true);
  assertEquals((await decideR2Mutation("delete", `${OTHER}/sound-library/a.wav`, ME, none)).allow, false);
  assertEquals((await decideR2Mutation("upload", `${OTHER}/sound-library/a.wav`, ME, admin)).allow, false);
  assertEquals((await decideR2Mutation("delete", `${OTHER}/songs/a.mp3`, ME, admin)).allow, false);
  assertEquals(await decideR2Mutation("upload", "news-covers/1-a.jpg", ME, none), { allow: true, createOnly: true });
  assertEquals((await decideR2Mutation("presign", "news-covers/1-a.jpg", ME, none)).allow, false);
  assertEquals((await decideR2Mutation("delete", "news-covers/1-a.jpg", ME, none)).allow, false);
});

Deno.test("requests without a signed-in account get 401", opts, async () => {
  const noHeader = await requireR2User(new Request("https://x.test", { method: "POST" }), cors);
  assert(noHeader instanceof Response);
  assertEquals(noHeader.status, 401);
  const junk = await requireR2User(new Request("https://x.test", { method: "POST", headers: { Authorization: "Basic abc" } }), cors);
  assert(junk instanceof Response);
  assertEquals(junk.status, 401);
});

Deno.test("storage allowance enforcement is off unless explicitly switched on", () => {
  for (const v of [undefined, "", "1", "TRUE", "yes", "false"]) assertEquals(allowanceEnforced(v), false);
  assertEquals(allowanceEnforced("true"), true);
});
