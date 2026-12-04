// Pre-translates the interface catalog into the bundled languages (public/locales/<lang>.json)
// through the yaj-translate function. Resumable: strings already in a file are skipped.
// Usage: node scripts/i18n/generate-locales.mjs es fr ht   (needs YAJ_TOKEN, a signed-in access token)
import fs from "node:fs";
import path from "node:path";
import { buildCatalog } from "./transform.mjs";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
const env = Object.fromEntries(fs.readFileSync(path.join(root, ".env"), "utf8").split("\n").filter((l) => l.includes("=")).map((l) => { const i = l.indexOf("="); return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^"|"$/g, "")]; }));
const endpoint = `${env.VITE_SUPABASE_URL}/functions/v1/yaj-translate`;
const token = process.env.YAJ_TOKEN;
if (!token) throw new Error("YAJ_TOKEN is required");

const catalog = buildCatalog(root);
const CHUNK = 50;
const CONCURRENCY = 8;

async function call(body) {
  const res = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json", apikey: env.VITE_SUPABASE_PUBLISHABLE_KEY, Authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

for (const lang of process.argv.slice(2)) {
  const file = path.join(root, "public/locales", `${lang}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const entries = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")).entries : {};
  const missing = catalog.strings.filter((s) => !(s in entries));
  const chunks = [];
  for (let i = 0; i < missing.length; i += CHUNK) chunks.push(missing.slice(i, i + CHUNK));
  let done = 0, failed = 0;
  const save = () => {
    const kept = Object.fromEntries(catalog.strings.filter((s) => s in entries).map((s) => [s, entries[s]]));
    fs.writeFileSync(file, JSON.stringify({ version: catalog.version, entries: kept }));
  };
  const worker = async () => {
    for (let chunk; (chunk = chunks.shift()); ) {
      try {
        const { items } = await call({ mode: "ui", target: lang, texts: chunk });
        items.forEach((item, i) => { if (item.text && item.lang !== "") entries[chunk[i]] = item.text; });
      } catch (e) {
        failed++;
        console.error(lang, "chunk failed:", e.message);
        if (/^(401|402|429)/.test(e.message)) chunks.length = 0;
      }
      if (++done % 20 === 0) { save(); console.log(lang, `${done} chunks done`); }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  save();
  console.log(lang, "complete:", Object.keys(entries).length, "of", catalog.strings.length, "failed chunks:", failed);
}
