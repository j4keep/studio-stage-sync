// Vite plugin: wraps user-facing strings in src/ with i18n runtime lookups at build time,
// exposes the full string catalog as "virtual:i18n-catalog", and defines __I18N_VERSION__.
import { buildCatalog, shouldTransform, transformSource } from "./transform.mjs";

export default function yajI18n() {
  let catalog;
  const get = () => (catalog ||= buildCatalog(process.cwd()));
  return {
    name: "yaj-i18n",
    enforce: "pre",
    config() {
      return { define: { __I18N_VERSION__: JSON.stringify(get().version) } };
    },
    resolveId(id) {
      if (id === "virtual:i18n-catalog") return "\0virtual:i18n-catalog";
    },
    load(id) {
      if (id === "\0virtual:i18n-catalog") return `export default ${JSON.stringify(get())};`;
    },
    transform(code, id) {
      if (!shouldTransform(id)) return null;
      const result = transformSource(code, id.split("?")[0]);
      return result.map ? { code: result.code, map: result.map } : null;
    },
  };
}
