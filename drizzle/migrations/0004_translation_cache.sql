CREATE TABLE public.translation_cache (
  target_lang text NOT NULL,
  source_hash text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('ui', 'content')),
  source_text text,
  source_lang text,
  translated text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (target_lang, source_hash)
);

GRANT ALL ON public.translation_cache TO service_role;

ALTER TABLE public.translation_cache ENABLE ROW LEVEL SECURITY;

COMMENT ON TABLE public.translation_cache IS 'Saved translations of interface text and public content, written and read only by the yaj-translate function. Private messages are never stored here.';