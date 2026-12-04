// Interface translation runtime. A build step (scripts/i18n) wraps the app's English
// strings in these lookups, so screens stay written in plain English and a dictionary
// for the active language swaps the wording in. English uses no dictionary.

const LS_LANG = "yaj:lang";
const LS_DICT = "yaj:i18n-dict";
const RTL = new Set(["ar", "he", "fa", "ur", "ps", "dv"]);

let language = "en";
let dictionary: Map<string, string> | null = null;
let dictionaryVersion = "";

export const catalogVersion = (): string => (typeof __I18N_VERSION__ === "string" ? __I18N_VERSION__ : "dev");
export const isRtl = (code: string) => RTL.has(code.split("-")[0]);
export const getLanguage = () => language;
export const getDictionaryVersion = () => dictionaryVersion;
export const hasDictionary = () => dictionary !== null;

function applyDocument() {
  if (typeof document === "undefined") return;
  document.documentElement.lang = language;
  document.documentElement.dir = isRtl(language) ? "rtl" : "ltr";
}

export function getStoredLanguage(): string {
  try {
    return localStorage.getItem(LS_LANG) || "en";
  } catch {
    return "en";
  }
}

export function storeLanguage(code: string) {
  try {
    localStorage.setItem(LS_LANG, code);
  } catch { /* storage unavailable */ }
}

function persist() {
  try {
    if (!dictionary) localStorage.removeItem(LS_DICT);
    else localStorage.setItem(LS_DICT, JSON.stringify({ lang: language, version: dictionaryVersion, entries: Object.fromEntries(dictionary) }));
  } catch { /* over quota: the dictionary is simply fetched again next time */ }
}

/** Make `code` the active language. `entries` is null for English. */
export function setActiveDictionary(code: string, entries: Record<string, string> | null, version = "") {
  language = code;
  dictionary = entries ? new Map(Object.entries(entries)) : null;
  dictionaryVersion = entries ? version : "";
  storeLanguage(code);
  persist();
  applyDocument();
}

/** Add late-arriving translations to the active dictionary without a reload. */
export function mergeEntries(code: string, entries: Record<string, string>, version?: string) {
  if (code !== language || !dictionary) return;
  for (const [k, v] of Object.entries(entries)) dictionary.set(k, v);
  if (version) dictionaryVersion = version;
  persist();
}

// Start with the last language used on this device so the first paint is already translated.
try {
  const stored = getStoredLanguage();
  if (stored !== "en") {
    const cached = JSON.parse(localStorage.getItem(LS_DICT) || "null");
    if (cached && cached.lang === stored && cached.entries) {
      language = stored;
      dictionary = new Map(Object.entries(cached.entries as Record<string, string>));
      dictionaryVersion = cached.version || "";
    }
  }
  applyDocument();
} catch { /* fall back to English */ }

/** Translate a static interface string, keeping its surrounding whitespace. */
export function __ts(source: string): string {
  if (!dictionary || typeof source !== "string") return source;
  const direct = dictionary.get(source);
  if (direct !== undefined) return direct;
  const core = source.trim();
  if (core.length === source.length) return source;
  const hit = dictionary.get(core);
  if (hit === undefined) return source;
  const lead = source.length - source.trimStart().length;
  return source.slice(0, lead) + hit + source.slice(lead + core.length);
}

/** Translate a value only when it is a known interface string; anything else passes through. */
export function __tx<T>(value: T): T {
  return dictionary && typeof value === "string" ? (__ts(value) as unknown as T) : value;
}

/** Template tag: translates the sentence around its values ("{0} members"). */
export function __tt(strings: TemplateStringsArray, ...values: unknown[]): string {
  if (dictionary) {
    let pattern = strings[0];
    for (let i = 0; i < values.length; i++) pattern += `{${i}}` + strings[i + 1];
    const translated = __ts(pattern);
    if (translated !== pattern) return translated.replace(/\{(\d+)\}/g, (_, n) => String(__tx(values[Number(n)])));
  }
  let out = strings[0];
  for (let i = 0; i < values.length; i++) out += String(values[i]) + strings[i + 1];
  return out;
}

/** Manual lookup for code the build step cannot see. */
export const t = __ts;
