// Loads the interface dictionary for a language.
// Bundled languages come from /locales/<lang>.json; any other language is prepared on demand
// through the yaj-translate function, which saves each result so it is only translated once.
import { supabase } from "@/integrations/supabase/client";
import { catalogVersion } from "./runtime";

export type DictionaryLoad = {
  entries: Record<string, string>;
  version: string;
  /** Background preparation of missing strings; resolves true when every string is covered. */
  remaining?: Promise<boolean>;
};

const CHUNK = 50;
const CONCURRENCY = 6;

async function fetchBundled(lang: string) {
  try {
    const res = await fetch(`/locales/${lang}.json`, { cache: "no-cache" });
    if (!res.ok || !(res.headers.get("content-type") || "").includes("json")) return null;
    const body = await res.json();
    return body && typeof body.entries === "object" ? (body as { version: string; entries: Record<string, string> }) : null;
  } catch {
    return null;
  }
}

export async function loadDictionary(
  lang: string,
  signedIn: boolean,
  onPart: (entries: Record<string, string>, done: number, total: number) => void,
  isCancelled: () => boolean = () => false,
): Promise<DictionaryLoad> {
  const version = catalogVersion();
  const bundled = await fetchBundled(lang);
  const entries: Record<string, string> = { ...(bundled?.entries ?? {}) };
  if (bundled?.version === version || !signedIn) return { entries, version: bundled?.version ?? "" };

  // Fill in whatever the bundled file does not cover (new screens, or a language with no file).
  const remaining = (async () => {
    const { default: catalog } = await import("virtual:i18n-catalog");
    const saved = await supabase.functions.invoke("yaj-translate", { body: { mode: "ui-dict", target: lang } });
    if (saved.data?.entries) {
      Object.assign(entries, saved.data.entries);
      onPart(saved.data.entries, 0, 1);
    }
    const missing = catalog.strings.filter((s) => !(s in entries)).sort((a, b) => a.length - b.length);
    const chunks: string[][] = [];
    for (let i = 0; i < missing.length; i += CHUNK) chunks.push(missing.slice(i, i + CHUNK));
    const total = chunks.length;
    let done = 0;
    let failed = 0;
    let stop = false;
    const worker = async () => {
      for (let chunk: string[] | undefined; !stop && !isCancelled() && (chunk = chunks.shift()); ) {
        const { data, error } = await supabase.functions.invoke("yaj-translate", { body: { mode: "ui", target: lang, texts: chunk } });
        done++;
        if (error || !Array.isArray(data?.items)) {
          // Out of credits or over the limit: keep what we have; untranslated text stays in English.
          const status = (error as { context?: { status?: number } } | null)?.context?.status;
          if (status === 401 || status === 402 || status === 429) stop = true;
          failed++;
          continue;
        }
        const part: Record<string, string> = {};
        (data.items as { text: string; lang: string }[]).forEach((item, i) => {
          if (item?.text && item.lang !== "") part[chunk![i]] = item.text;
        });
        Object.assign(entries, part);
        onPart(part, done, total);
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    return !stop && !failed && !isCancelled();
  })().catch(() => false); // translation service unavailable: English stays readable

  return { entries, version, remaining };
}
