import { assert, assertEquals } from "https://deno.land/std@0.224.0/assert/mod.ts";
import { attachDocument, audioParts, decodeBase64, hasFilePart, hasUnmeteredMedia, MAX_DOCUMENT_CHARS, readDocument, readMessages } from "./inputs.ts";
import { QUOTA_ENV, quotaEnforced, requireAiFeature } from "../_shared/ai-guard.ts";

const cors = { "Access-Control-Allow-Origin": "*" };
const user = (content: unknown) => [{ role: "user", content }] as never;

Deno.test("malformed chat requests are rejected", () => {
  for (const body of [null, 5, "x", {}, { messages: "hi" }, { messages: [] }, { messages: [null] }, { messages: [{ content: "x" }] },
    { messages: [{ role: "user" }] }, { messages: [{ role: "user", content: 5 }] }, { messages: Array(201).fill({ role: "user", content: "x" }) }]) {
    assertEquals(readMessages(body), null);
  }
  assertEquals(readMessages({ messages: [{ role: "user", content: "hi" }] })?.length, 1);
});

Deno.test("a document is recognised only on the dedicated path, and malformed ones are rejected", () => {
  assertEquals(readDocument({ messages: [] }), null);
  assertEquals(readDocument({ document: null }), null);
  assertEquals(readDocument({ isDocument: true, document_flag: true }), null, "a flag alone is not a document");
  for (const d of ["text", 5, true, [], {}, { text: "" }, { text: "   " }, { text: 7 }, { text: "x".repeat(MAX_DOCUMENT_CHARS + 1) },
    { text: "ok", name: 5 }, { text: "ok", truncated: "yes" }]) {
    const r = readDocument({ document: d });
    assert(r && "error" in r, JSON.stringify(d).slice(0, 40));
  }
  assertEquals(readDocument({ document: { text: "body", name: " a\nb.pdf ", truncated: true } }), { name: "a b.pdf", text: "body", truncated: true });
  assertEquals(readDocument({ document: { text: "x".repeat(MAX_DOCUMENT_CHARS) } }), { name: "document", text: "x".repeat(MAX_DOCUMENT_CHARS), truncated: false });
  const longName = readDocument({ document: { text: "b", name: "n".repeat(500) } });
  assert(longName && !("error" in longName) && longName.name.length === 200);
});

Deno.test("the document is added to the latest user message only", () => {
  const doc = { name: "a.pdf", text: "BODY", truncated: true };
  const out = attachDocument([{ role: "assistant", content: "hi" }, { role: "user", content: "sum it up" }], doc)!;
  assertEquals(out[1].content, [{ type: "text", text: "sum it up" }, { type: "text", text: "Attached document: a.pdf (truncated)\n\nBODY" }]);
  assertEquals(attachDocument([{ role: "user", content: "q" }, { role: "assistant", content: "a" }], doc), null);
});

Deno.test("a file part anywhere in the conversation counts as a document", () => {
  assertEquals(hasFilePart(user("plain")), false);
  assertEquals(hasFilePart(user([{ type: "text", text: "Attached document: pasted" }])), false, "pasted text cannot be told apart");
  assertEquals(hasFilePart([{ role: "user", content: [{ type: "file", file: { filename: "a.pdf", file_data: "data:application/pdf;base64,AA" } }] },
    { role: "assistant", content: "ok" }, { role: "user", content: "next" }]), true);
});

Deno.test("audio clips are found in every message and hidden audio is flagged", () => {
  const msgs = [
    { role: "user", content: [{ type: "input_audio", input_audio: { data: "AAAA", format: "WAV" } }] },
    { role: "assistant", content: "ok" },
    { role: "user", content: [{ type: "text", text: "and this" }, { type: "input_audio", input_audio: { data: "BBBB", format: "mp3", duration: 1 } }, { type: "input_audio" }] },
  ];
  assertEquals(audioParts(msgs), [{ format: "wav", data: "AAAA" }, { format: "mp3", data: "BBBB" }, { format: "", data: "" }]);
  assertEquals(hasUnmeteredMedia(msgs), false);
  assertEquals(hasUnmeteredMedia(user([{ type: "image_url", image_url: { url: "data:image/png;base64,AA" } }])), false);
  assertEquals(hasUnmeteredMedia(user([{ type: "image_url", image_url: { url: " data:audio/mpeg;base64,AA" } }])), true);
  assertEquals(hasUnmeteredMedia(user([{ type: "file", file: { file_data: "data:video/mp4;base64,AA" } }])), true);
  assertEquals(hasUnmeteredMedia(user([{ type: "video_url", video_url: { url: "https://x/y.mp4" } }])), true);
});

Deno.test("base64 is decoded with or without a data URL prefix; rubbish is rejected", () => {
  assertEquals(decodeBase64("AQID"), new Uint8Array([1, 2, 3]));
  assertEquals(decodeBase64("data:audio/wav;base64,AQID"), new Uint8Array([1, 2, 3]));
  assertEquals(decodeBase64(""), null);
  assertEquals(decodeBase64("***"), null);
});

Deno.test("documents are enforced by default, log-only when switched off, and need a verified account when enforced", { sanitizeOps: false, sanitizeResources: false }, async () => {
  assertEquals(quotaEnforced("yaj-document", undefined), true);
  assertEquals(quotaEnforced("yaj-document", "off"), false);
  assertEquals(quotaEnforced("yaj-document", "ask-yaj"), false, "opting chat in does not opt documents in");
  assertEquals(quotaEnforced("yaj-document", "ask-yaj,yaj-document"), true);
  Deno.env.set(QUOTA_ENV, "off");
  assertEquals(await requireAiFeature(null, "yaj-document", cors), null);
  Deno.env.set(QUOTA_ENV, "yaj-document");
  try {
    const res = await requireAiFeature(null, "yaj-document", cors);
    assertEquals(res?.status, 401);
    await res?.body?.cancel();
  } finally {
    Deno.env.delete(QUOTA_ENV);
  }
});
