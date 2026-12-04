# Architecture rules
- Keep Explore department artwork in CDN asset pointers and its retail tile palette in global semantic CSS tokens; this preserves lightweight assets and themed card styling.
- Keep the sitemap static and limited to public, independently addressable URLs; hash-based and signed-in pages are not separate crawlable pages, so do not list their fragments or private content.
- Write interface text as plain English in components; `scripts/i18n` wraps it at build time (Vite plugin `yaj-i18n`) and looks it up in the active dictionary. Never hand-write per-language label maps or translate rendered DOM; one catalog covers every screen.
- Bundled dictionaries live in `public/locales/<lang>.json`; after adding screens or strings, refresh them with `scripts/i18n/generate-locales.mjs`. Other languages are prepared on demand and saved in `translation_cache`, so a string is translated once per language.
- Mark anything that must stay as written (names, language pickers, user text) with `translate="no"`, and show user-written public text through `TranslatedText`, so originals are never overwritten and the "Translated by YAJ" note stays consistent.
- All translation goes through the `yaj-translate` function (signed-in only, hourly limits, AI Gateway SDK). Private message text uses mode `message`, which is never cached or logged.
