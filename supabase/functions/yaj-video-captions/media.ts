// Pure checks for feed video captions: which media may be read, how long it is, and whether timed
// segments really carry the words the speech model heard. Nothing here invents timing.
// The timing model reads at most about 15 MB of video through the gateway (measured: 14.2 MB works, 15.7 MB is refused).
export const MAX_BYTES = 14_000_000;
export const MAX_SECONDS = 600;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FILE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,120}\.(mp4|mov|m4v)$/i;
export const LANGUAGE = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/;

export type MediaRef = { ok: true; url: string; mime: string; ext: string } | { ok: false; code: "unsupported_source" };

/**
 * Only a feed upload of the post's own author is accepted: the public `media` bucket, folder
 * `posts/<author id>/<file>`, on this project's own storage origin. Anything else (other hosts, other folders,
 * query strings, encoded characters, R2 keys) is refused, so a post's editable URL cannot point captions elsewhere.
 */
export function feedVideoRef(mediaUrl: unknown, authorId: unknown, projectUrl: string): MediaRef {
  const no: MediaRef = { ok: false, code: "unsupported_source" };
  if (typeof mediaUrl !== "string" || mediaUrl.length > 500 || typeof authorId !== "string" || !UUID.test(authorId)) return no;
  let u: URL, origin: string;
  try { u = new URL(mediaUrl); origin = new URL(projectUrl).origin; } catch { return no; }
  if (u.origin !== origin || u.protocol !== "https:" || u.search || u.hash || u.username || u.password) return no;
  if (mediaUrl.includes("%") || mediaUrl.includes("\\")) return no;
  const parts = u.pathname.split("/");
  // "", storage, v1, object, public, media, posts, <author>, <file>
  if (parts.length !== 9 || parts.slice(1, 7).join("/") !== "storage/v1/object/public/media/posts") return no;
  if (parts[7] !== authorId || !FILE.test(parts[8])) return no;
  const ext = parts[8].split(".").pop()!.toLowerCase();
  return { ok: true, url: `${origin}/storage/v1/object/public/media/posts/${authorId}/${parts[8]}`, ext, mime: ext === "mov" ? "video/quicktime" : "video/mp4" };
}

/** Duration in seconds from the MP4/MOV movie header, or null when the file has none we can read. */
export function mp4DurationSeconds(bytes: Uint8Array): number | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const type = (o: number) => String.fromCharCode(bytes[o], bytes[o + 1], bytes[o + 2], bytes[o + 3]);
  const find = (start: number, end: number, name: string): [number, number] | null => {
    let o = start;
    for (let guard = 0; guard < 10_000 && o + 8 <= end; guard++) {
      let size = view.getUint32(o), header = 8;
      if (size === 1) { if (o + 16 > end) return null; size = Number(view.getBigUint64(o + 8)); header = 16; }
      else if (size === 0) size = end - o;
      if (size < header || o + size > end) return null;
      if (type(o + 4) === name) return [o + header, o + size];
      o += size;
    }
    return null;
  };
  const moov = find(0, bytes.length, "moov");
  if (!moov) return null;
  const mvhd = find(moov[0], moov[1], "mvhd");
  if (!mvhd || mvhd[1] - mvhd[0] < 20) return null;
  const v = bytes[mvhd[0]];
  let scale: number, dur: number;
  if (v === 1) { if (mvhd[1] - mvhd[0] < 32) return null; scale = view.getUint32(mvhd[0] + 20); dur = Number(view.getBigUint64(mvhd[0] + 24)); }
  else { scale = view.getUint32(mvhd[0] + 12); dur = view.getUint32(mvhd[0] + 16); }
  if (!scale || !Number.isFinite(dur)) return null;
  const s = dur / scale;
  return s > 0 && Number.isFinite(s) ? s : null;
}

const letters = (t: string) => t.toLowerCase().normalize("NFKC").replace(/[^\p{L}\p{N}]/gu, "");
const pairs = (t: string) => { const m = new Map<string, number>(); for (let i = 0; i + 1 < t.length; i++) { const k = t.slice(i, i + 2); m.set(k, (m.get(k) ?? 0) + 1); } return m; };

/**
 * How closely the timed segments carry the text the speech model heard (0..1), compared as letter pairs so it
 * works for languages written without spaces. Low agreement means the timing model made words up or dropped them.
 */
export function transcriptAgreement(transcript: string, segments: { text: string }[]): number {
  const a = letters(transcript), b = letters(segments.map((s) => s.text).join(" "));
  if (a.length < 2 || b.length < 2) return a === b && a.length > 0 ? 1 : 0;
  const pa = pairs(a), pb = pairs(b);
  let shared = 0;
  for (const [k, n] of pa) shared += Math.min(n, pb.get(k) ?? 0);
  return Math.min(shared / (a.length - 1), shared / (b.length - 1));
}
