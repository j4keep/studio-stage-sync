import { assertEquals, assert } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { feedVideoRef, mp4DurationSeconds, transcriptAgreement } from "./media.ts";

const P = "https://proj.supabase.co";
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const ok = `${P}/storage/v1/object/public/media/posts/${A}/1700000000000.mp4`;

Deno.test("accepts only the author's own feed upload", () => {
  assertEquals(feedVideoRef(ok, A, P).ok, true);
  for (const bad of [
    ok.replace(A, B),                                             // another account's folder
    `https://evil.example/storage/v1/object/public/media/posts/${A}/a.mp4`,
    `${P}/functions/v1/r2-download?key=legal/${A}/a.mp4`,         // R2 key from an editable URL
    `${P}/storage/v1/object/public/media/resumes/${A}/a.mp4`,
    `${P}/storage/v1/object/public/private-resumes/posts/${A}/a.mp4`,
    `${P}/storage/v1/object/public/media/posts/${A}/../${B}/a.mp4`,
    `${P}/storage/v1/object/public/media/posts/${A}/%2e%2e/a.mp4`,
    `${P}/storage/v1/object/public/media/posts/${A}/a.mp4?x=1`,
    `${P}/storage/v1/object/sign/media/posts/${A}/a.mp4`,
    `${P}/storage/v1/object/public/media/posts/${A}/a.jpg`,
    `http://proj.supabase.co/storage/v1/object/public/media/posts/${A}/a.mp4`,
    `${P}@evil.example/storage/v1/object/public/media/posts/${A}/a.mp4`,
  ]) assertEquals(feedVideoRef(bad, A, P).ok, false, bad);
  assertEquals(feedVideoRef(ok, "not-a-uuid", P).ok, false);
  assertEquals(feedVideoRef(null, A, P).ok, false);
});

function box(name: string, payload: Uint8Array) {
  const out = new Uint8Array(8 + payload.length);
  new DataView(out.buffer).setUint32(0, out.length);
  out.set(new TextEncoder().encode(name), 4); out.set(payload, 8);
  return out;
}
const join = (...p: Uint8Array[]) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };

Deno.test("reads the real duration from the movie header and refuses files without one", () => {
  const mvhd = new Uint8Array(100); const v = new DataView(mvhd.buffer);
  v.setUint32(12, 1000); v.setUint32(16, 16500);
  const file = join(box("ftyp", new Uint8Array(8)), box("moov", box("mvhd", mvhd)), box("mdat", new Uint8Array(32)));
  assertEquals(mp4DurationSeconds(file), 16.5);
  assertEquals(mp4DurationSeconds(box("mdat", new Uint8Array(32))), null);
  assertEquals(mp4DurationSeconds(new Uint8Array([1, 2, 3])), null);
});

Deno.test("timed segments must carry the words that were actually heard", () => {
  const heard = "Hello everyone, welcome to my music channel. Today I am going to show you my new guitar.";
  assert(transcriptAgreement(heard, [{ text: "Hello, everyone. Welcome to my music channel." }, { text: "Today I am going to show you my new guitar" }]) > 0.95);
  assert(transcriptAgreement(heard, [{ text: "He didn't make no mess in your home, did he?" }]) < 0.3);
  assert(transcriptAgreement(heard, [{ text: "Hello everyone" }]) < 0.3);
  assertEquals(transcriptAgreement("", [{ text: "x" }]), 0);
});
