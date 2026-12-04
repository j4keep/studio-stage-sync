# Architecture rules
- Keep Explore department artwork in CDN asset pointers and its retail tile palette in global semantic CSS tokens; this preserves lightweight assets and themed card styling.
- Keep the sitemap static and limited to public, independently addressable URLs; hash-based and signed-in pages are not separate crawlable pages, so do not list their fragments or private content.
