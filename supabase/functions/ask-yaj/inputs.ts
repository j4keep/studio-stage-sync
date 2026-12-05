/** Request checks for ask-yaj. Pure functions: nothing here reads the environment or the database. */
export const MAX_DOCUMENT_CHARS = 60000;
export const MAX_MESSAGES = 200;

export type Doc = { name: string; text: string; truncated: boolean };
type Part = Record<string, unknown>;
export type ChatMessage = { role: string; content: string | Part[] };

function parts(m: ChatMessage): Part[] {
  return Array.isArray(m.content) ? m.content.filter((p): p is Part => !!p && typeof p === "object") : [];
}

/** Messages as an array of { role, content }, or null when the body is not a chat request. */
export function readMessages(body: unknown): ChatMessage[] | null {
  const raw = (body as { messages?: unknown } | null)?.messages;
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_MESSAGES) return null;
  for (const m of raw) {
    if (!m || typeof m !== "object" || typeof (m as ChatMessage).role !== "string") return null;
    const c = (m as ChatMessage).content;
    if (typeof c !== "string" && !Array.isArray(c)) return null;
  }
  return raw as ChatMessage[];
}

/**
 * The dedicated document path: a top-level `document` object carrying the extracted text.
 * Its presence is what counts as a document analysis. Returns null when absent, an error string when malformed.
 */
export function readDocument(body: unknown): Doc | null | { error: string } {
  const d = (body as { document?: unknown } | null)?.document;
  if (d === undefined || d === null) return null;
  if (typeof d !== "object" || Array.isArray(d)) return { error: "Invalid document." };
  const { name, text, truncated } = d as Record<string, unknown>;
  if (typeof text !== "string" || !text.trim()) return { error: "The document has no readable text." };
  if (text.length > MAX_DOCUMENT_CHARS) return { error: "The document is too long." };
  if (name !== undefined && typeof name !== "string") return { error: "Invalid document name." };
  if (truncated !== undefined && typeof truncated !== "boolean") return { error: "Invalid document." };
  const clean = (typeof name === "string" ? name : "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 200) || "document";
  return { name: clean, text, truncated: truncated === true };
}

/** Adds the document to the latest message, which must be the user's. Returns null when it is not. */
export function attachDocument(messages: ChatMessage[], doc: Doc): ChatMessage[] | null {
  const last = messages[messages.length - 1];
  if (last.role !== "user") return null;
  const question: Part[] = typeof last.content === "string" ? [{ type: "text", text: last.content }] : last.content;
  const attached = { type: "text", text: `Attached document: ${doc.name}${doc.truncated ? " (truncated)" : ""}\n\n${doc.text}` };
  return [...messages.slice(0, -1), { role: "user", content: [...question, attached] }];
}

/** True when any message carries a file part: a document sent around the dedicated path still counts as one. */
export function hasFilePart(messages: ChatMessage[]): boolean {
  return messages.some((m) => parts(m).some((p) => p.type === "file"));
}

/** Every audio clip in the request, in any message. */
export function audioParts(messages: ChatMessage[]): { format: string; data: string }[] {
  const out: { format: string; data: string }[] = [];
  for (const m of messages) {
    for (const p of parts(m)) {
      if (p.type !== "input_audio") continue;
      const a = (p.input_audio ?? {}) as Record<string, unknown>;
      out.push({ format: typeof a.format === "string" ? a.format.toLowerCase() : "", data: typeof a.data === "string" ? a.data : "" });
    }
  }
  return out;
}

/** True when audio or video is tucked into a part that is not an audio clip, which would dodge measuring. */
export function hasUnmeteredMedia(messages: ChatMessage[]): boolean {
  const media = (v: unknown) => typeof v === "string" && /^data:(audio|video)\//i.test(v.trim());
  return messages.some((m) => parts(m).some((p) => {
    if (p.type === "input_audio" || p.type === "text") return false;
    const file = (p.file ?? {}) as Record<string, unknown>;
    const image = (p.image_url ?? {}) as Record<string, unknown>;
    return media(file.file_data) || media(image.url) || p.type === "audio" || p.type === "video" || p.type === "video_url" || p.type === "audio_url";
  }));
}

/** Decodes base64 or a base64 data URL; null when it is not valid. */
export function decodeBase64(data: string): Uint8Array | null {
  try {
    const raw = data.replace(/^data:[^,]*,/, "").replace(/\s+/g, "");
    if (!raw) return null;
    return Uint8Array.from(atob(raw), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}
