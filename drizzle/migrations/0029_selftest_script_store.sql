CREATE TABLE public.yaj_selftest_scripts(
  name text PRIMARY KEY CHECK (name ~ '^[a-z0-9_]{1,64}$'),
  body text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE public.yaj_selftest_scripts IS 'Copies of supabase/tests/*.sql (rollback-only self-tests) for running them from the privileged SQL tool. Service access only; never read by the app.';
GRANT ALL ON public.yaj_selftest_scripts TO service_role;
ALTER TABLE public.yaj_selftest_scripts ENABLE ROW LEVEL SECURITY;