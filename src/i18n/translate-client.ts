// Client for translating written content (posts, listings, messages) through yaj-translate.
// It skips text that needs no translation, batches requests, and remembers results so the
// same text is never requested twice from one device.
import { supabase } from "@/integrations/supabase/client";

export type TranslationResult = { text: string; translated: boolean; lang: string };
export type TranslationMode = "content" | "message";

const STOPWORDS: Record<string, string[]> = {
  en: ["the", "and", "you", "is", "are", "to", "of", "for", "this", "that", "with", "my", "have", "it", "in", "on", "we", "was", "your", "not"],
  es: ["el", "la", "los", "las", "que", "y", "es", "en", "por", "para", "con", "una", "un", "mi", "está", "muy", "pero", "como", "del", "más"],
  fr: ["le", "la", "les", "et", "est", "des", "un", "une", "pour", "que", "dans", "avec", "je", "vous", "pas", "sur", "ce", "nous", "mon", "très"],
  pt: ["o", "os", "as", "que", "e", "é", "em", "para", "com", "uma", "um", "não", "meu", "você", "mas", "por", "muito", "está", "isso", "do"],
  ht: ["mwen", "ou", "li", "nou", "yo", "ki", "nan", "pou", "ak", "se", "pa", "sa", "yon", "gen", "tout", "lè", "fè", "bon", "anpil", "kote"],
  de: ["der", "die", "das", "und", "ist", "ich", "nicht", "ein", "eine", "mit", "für", "auf", "sie", "wir", "zu", "es", "den", "auch", "sind", "wie"],
  it: ["il", "la", "che", "e", "è", "di", "per", "un", "una", "non", "con", "sono", "mi", "ma", "come", "questo", "più", "anche", "del", "gli"],
};

const SCRIPTS: [RegExp, string[]][] = [
  [/[\u4e00-\u9fff]/g, ["zh", "yue", "cmn"]],
  [/[\u3040-\u30ff]/g, ["ja"]],
  [/[\uac00-\ud7af]/g, ["ko"]],
  [/[\u0600-\u06ff]/g, ["ar", "fa", "ur", "ps"]],
  [/[\u0400-\u04ff]/g, ["ru", "uk", "bg", "sr", "mk", "kk", "ky", "mn", "tg"]],
  [/[\u0590-\u05ff]/g, ["he"]],
  [/[\u0900-\u097f]/g, ["hi", "mr", "ne"]],
  [/[\u0e00-\u0e7f]/g, ["th"]],
  [/[\u0370-\u03ff]/g, ["el"]],
];

const strip = (text: string) =>
  text.replace(/https?:\/\/\S+|www\.\S+|\S+@\S+\.\S+|[@#][\p{L}\p{N}_.]+/gu, " ");

/** Text made only of links, tags, numbers or emoji has nothing to translate. */
export function worthTranslating(text: string | null | undefined): text is string {
  if (!text) return false;
  return (strip(text).match(/\p{L}/gu) || []).length >= 2;
}

/** Messages that look like passwords, verification codes or identifiers are never auto-translated. */
export function looksSensitive(text: string): boolean {
  const t = text.trim();
  if (/^\S{4,}$/.test(t) && /\d/.test(t)) return true;
  return /\b(password|passcode|otp|pin|verification code|security code|contraseña|mot de passe|senha|modpas)\b/i.test(t);
}

/** Cheap on-device guess so text already in the viewer's language costs no request. */
export function likelySameLanguage(text: string, target: string): boolean {
  const base = target.split("-")[0];
  const clean = strip(text);
  const letters = (clean.match(/\p{L}/gu) || []).length || 1;
  for (const [pattern, langs] of SCRIPTS) {
    const share = (clean.match(pattern) || []).length / letters;
    if (share > 0.4) return langs.includes(base);
  }
  // Latin script from here on.
  if (SCRIPTS.some(([, langs]) => langs.includes(base))) return false;
  const words = clean.toLowerCase().split(/[^\p{L}']+/u).filter(Boolean);
  const scores = Object.entries(STOPWORDS)
    .map(([lang, list]) => [lang, words.filter((w) => list.includes(w)).length] as const)
    .sort((a, b) => b[1] - a[1]);
  const [best, second] = scores;
  return best[0] === base && best[1] >= 2 && best[1] >= second[1] * 1.5 + 1;
}

const memo = new Map<string, Promise<TranslationResult>>();
type Pending = { text: string; resolve: (r: TranslationResult) => void; reject: (e: unknown) => void };
const queues = new Map<string, { items: Pending[]; timer: ReturnType<typeof setTimeout> }>();

async function flush(key: string, mode: TranslationMode, target: string) {
  const queue = queues.get(key);
  queues.delete(key);
  if (!queue) return;
  for (let i = 0; i < queue.items.length; i += 10) {
    const batch = queue.items.slice(i, i + 10);
    try {
      const { data, error } = await supabase.functions.invoke("yaj-translate", {
        body: { mode, target, texts: batch.map((b) => b.text.slice(0, 4000)) },
      });
      if (error || !Array.isArray(data?.items)) throw error || new Error("Translation unavailable");
      batch.forEach((b, n) => b.resolve(data.items[n] ?? { text: b.text, translated: false, lang: "" }));
    } catch (e) {
      batch.forEach((b) => b.reject(e));
    }
  }
}

/** Translate one text into `target`. Rejects when the service is unavailable; callers keep the original. */
export function translateText(text: string, target: string, mode: TranslationMode): Promise<TranslationResult> {
  const key = `${mode}:${target}`;
  const memoKey = `${key}:${text}`;
  const known = memo.get(memoKey);
  if (known) return known;
  const promise = new Promise<TranslationResult>((resolve, reject) => {
    let queue = queues.get(key);
    if (!queue) {
      queue = { items: [], timer: setTimeout(() => void flush(key, mode, target), 80) };
      queues.set(key, queue);
    }
    queue.items.push({ text, resolve, reject });
  });
  memo.set(memoKey, promise);
  promise.catch(() => memo.delete(memoKey));
  return promise;
}
