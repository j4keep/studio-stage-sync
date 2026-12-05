-- Voice and document allowance foundation. Enforcement is opt-in on the server and is off by default.
-- Documents: counted as requests on the dedicated document path of ask-yaj (feature 'yaj-document'), through reserve_ai_quota.
--   Text a person pastes into an ordinary chat message cannot be told apart from a document and counts only as a chat request.
-- Voice: counted in whole seconds of audio measured by the backend (uncompressed WAV sent in; MP3 speech sent out).
--   A hold is taken for an upper bound before the upstream call and settled to the measured value afterwards.
--   A hold that is never settled keeps counting at its full bound.

INSERT INTO public.ai_quota_limits (feature, tier, window_kind, max_requests) VALUES
  ('yaj-document', 'free', 'utc_month', 5),
  ('yaj-document', 'plus', 'utc_month', 50),
  ('yaj-document', 'pro', 'utc_month', 150);

CREATE TABLE public.ai_voice_limits (
  tier text PRIMARY KEY CHECK (tier IN ('free', 'plus', 'pro')),
  max_seconds integer NOT NULL CHECK (max_seconds >= 0)
);
REVOKE ALL ON public.ai_voice_limits FROM PUBLIC;
REVOKE ALL ON public.ai_voice_limits FROM anon;
REVOKE ALL ON public.ai_voice_limits FROM authenticated;
GRANT SELECT ON public.ai_voice_limits TO service_role;
ALTER TABLE public.ai_voice_limits ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.ai_voice_limits IS 'Provisional voice allowance per tier, in seconds per UTC calendar month. Backend only.';
INSERT INTO public.ai_voice_limits (tier, max_seconds) VALUES ('free', 300), ('plus', 3600), ('pro', 10800);

CREATE TABLE public.ai_voice_usage (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  source text NOT NULL CHECK (source IN ('transcribe', 'speech', 'chat-audio')),
  reserved_seconds integer NOT NULL CHECK (reserved_seconds BETWEEN 1 AND 1800),
  actual_seconds integer CHECK (actual_seconds IS NULL OR (actual_seconds >= 0 AND actual_seconds <= reserved_seconds)),
  created_at timestamptz NOT NULL DEFAULT now(),
  settled_at timestamptz
);
REVOKE ALL ON public.ai_voice_usage FROM PUBLIC;
REVOKE ALL ON public.ai_voice_usage FROM anon;
REVOKE ALL ON public.ai_voice_usage FROM authenticated;
GRANT ALL ON public.ai_voice_usage TO service_role;
ALTER TABLE public.ai_voice_usage ENABLE ROW LEVEL SECURITY;
CREATE INDEX ai_voice_usage_user_created_idx ON public.ai_voice_usage (user_id, created_at);
COMMENT ON TABLE public.ai_voice_usage IS 'Voice allowance ledger: one row per admitted request. Counts actual_seconds once settled, reserved_seconds until then. Backend only.';

CREATE FUNCTION public.reserve_ai_voice_seconds(p_user_id uuid, p_source text, p_seconds integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_now timestamptz;
  v_tier text;
  v_limit integer;
  v_start timestamptz;
  v_end timestamptz;
  v_used bigint;
  v_allowed boolean;
  v_id uuid;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'voice allowance: user id is required' USING ERRCODE = '22004';
  END IF;
  IF p_source IS NULL OR p_source NOT IN ('transcribe', 'speech', 'chat-audio') THEN
    RAISE EXCEPTION 'voice allowance: unknown source' USING ERRCODE = '22023';
  END IF;
  IF p_seconds IS NULL OR p_seconds < 1 OR p_seconds > 1800 THEN
    RAISE EXCEPTION 'voice allowance: seconds must be between 1 and 1800' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('ai_voice:' || p_user_id::text, 0));

  v_now := pg_catalog.clock_timestamp();
  v_tier := public.ai_quota_user_tier(p_user_id, v_now);
  SELECT l.max_seconds INTO v_limit FROM public.ai_voice_limits l WHERE l.tier = v_tier;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'voice allowance: no limit configured for this tier' USING ERRCODE = '22023';
  END IF;
  SELECT w.window_start, w.window_end INTO v_start, v_end FROM public.ai_quota_window('utc_month', v_now) w;

  SELECT COALESCE(sum(COALESCE(u.actual_seconds, u.reserved_seconds)), 0) INTO v_used
  FROM public.ai_voice_usage u
  WHERE u.user_id = p_user_id AND u.created_at >= v_start AND u.created_at < v_end;

  v_allowed := v_used + p_seconds <= v_limit;
  IF v_allowed THEN
    INSERT INTO public.ai_voice_usage (user_id, source, reserved_seconds, created_at)
    VALUES (p_user_id, p_source, p_seconds, v_now) RETURNING id INTO v_id;
    v_used := v_used + p_seconds;
  END IF;

  RETURN jsonb_build_object(
    'allowed', v_allowed,
    'reservation_id', v_id,
    'tier', v_tier,
    'unit', 'seconds',
    'window', 'utc_month',
    'limit', v_limit,
    'used', v_used,
    'remaining', greatest(v_limit - v_used, 0),
    'requested', p_seconds,
    'resets_at', v_end
  );
END
$$;
COMMENT ON FUNCTION public.reserve_ai_voice_seconds(uuid, text, integer) IS 'Backend only. Holds a number of seconds against the account''s monthly voice allowance. The caller must pass seconds it measured or bounded itself, never a value supplied by the client.';

CREATE FUNCTION public.settle_ai_voice_seconds(p_reservation_id uuid, p_actual_seconds integer) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
BEGIN
  IF p_reservation_id IS NULL OR p_actual_seconds IS NULL OR p_actual_seconds < 0 THEN
    RAISE EXCEPTION 'voice allowance: reservation id and non-negative seconds are required' USING ERRCODE = '22023';
  END IF;
  UPDATE public.ai_voice_usage u
     SET actual_seconds = least(p_actual_seconds, u.reserved_seconds), settled_at = pg_catalog.clock_timestamp()
   WHERE u.id = p_reservation_id AND u.actual_seconds IS NULL;
  RETURN FOUND;
END
$$;
COMMENT ON FUNCTION public.settle_ai_voice_seconds(uuid, integer) IS 'Backend only. Settles a hold once to the measured seconds, never above the hold. Returns false when the hold is unknown or already settled.';

REVOKE ALL ON FUNCTION public.reserve_ai_voice_seconds(uuid, text, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.settle_ai_voice_seconds(uuid, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_ai_voice_seconds(uuid, text, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.settle_ai_voice_seconds(uuid, integer) TO service_role;

-- Self-test. Any failed check aborts this migration. Fixture rows live in a sub-transaction that is always rolled back.
DO $test$
DECLARE
  u uuid := gen_random_uuid();   -- fixture account ids: no auth user or profile behind them
  u2 uuid := gen_random_uuid();
  v_real uuid;
  r jsonb;
  a uuid;
  b uuid;
  w record;
  n integer;
  i integer;
  denied boolean;
  fn text;
  rl text;
BEGIN
  IF current_setting('plpgsql.check_asserts') <> 'on' THEN
    RAISE EXCEPTION 'voice allowance self-test: assertions are disabled';
  END IF;

  FOREACH fn IN ARRAY ARRAY['public.reserve_ai_voice_seconds(uuid, text, integer)', 'public.settle_ai_voice_seconds(uuid, integer)'] LOOP
    ASSERT NOT has_function_privilege('anon', fn, 'EXECUTE'), 'anon cannot execute ' || fn;
    ASSERT NOT has_function_privilege('authenticated', fn, 'EXECUTE'), 'authenticated cannot execute ' || fn;
    ASSERT has_function_privilege('service_role', fn, 'EXECUTE'), 'service_role can execute ' || fn;
    ASSERT NOT (SELECT p.prosecdef FROM pg_catalog.pg_proc p WHERE p.oid = fn::regprocedure), 'security invoker ' || fn;
  END LOOP;
  FOREACH fn IN ARRAY ARRAY['public.ai_voice_limits', 'public.ai_voice_usage'] LOOP
    FOREACH rl IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      ASSERT NOT has_table_privilege(rl, fn, 'SELECT') AND NOT has_table_privilege(rl, fn, 'INSERT')
         AND NOT has_table_privilege(rl, fn, 'UPDATE') AND NOT has_table_privilege(rl, fn, 'DELETE'), rl || ' has no access to ' || fn;
    END LOOP;
    ASSERT (SELECT c.relrowsecurity FROM pg_catalog.pg_class c WHERE c.oid = fn::regclass), 'row security on ' || fn;
  END LOOP;

  -- malformed input
  denied := false; BEGIN PERFORM public.reserve_ai_voice_seconds(NULL, 'speech', 10); EXCEPTION WHEN SQLSTATE '22004' THEN denied := true; END;
  ASSERT denied, 'null account rejected';
  denied := false; BEGIN PERFORM public.reserve_ai_voice_seconds(u, 'music', 10); EXCEPTION WHEN SQLSTATE '22023' THEN denied := true; END;
  ASSERT denied, 'unknown source rejected';
  denied := false; BEGIN PERFORM public.reserve_ai_voice_seconds(u, NULL, 10); EXCEPTION WHEN SQLSTATE '22023' THEN denied := true; END;
  ASSERT denied, 'null source rejected';
  FOREACH i IN ARRAY ARRAY[0, -5, 1801] LOOP
    denied := false; BEGIN PERFORM public.reserve_ai_voice_seconds(u, 'speech', i); EXCEPTION WHEN SQLSTATE '22023' THEN denied := true; END;
    ASSERT denied, 'seconds out of range rejected: ' || i;
  END LOOP;
  denied := false; BEGIN PERFORM public.reserve_ai_voice_seconds(u, 'speech', NULL); EXCEPTION WHEN SQLSTATE '22023' THEN denied := true; END;
  ASSERT denied, 'null seconds rejected';
  denied := false; BEGIN PERFORM public.settle_ai_voice_seconds(gen_random_uuid(), -1); EXCEPTION WHEN SQLSTATE '22023' THEN denied := true; END;
  ASSERT denied, 'negative settle rejected';
  denied := false; BEGIN PERFORM public.settle_ai_voice_seconds(NULL, 1); EXCEPTION WHEN SQLSTATE '22023' THEN denied := true; END;
  ASSERT denied, 'null reservation rejected';
  ASSERT NOT public.settle_ai_voice_seconds(gen_random_uuid(), 5), 'unknown reservation settles nothing';

  BEGIN
    -- free allowance of 300 seconds: holds count in full until settled
    r := public.reserve_ai_voice_seconds(u, 'speech', 200);
    ASSERT (r->>'allowed')::boolean AND (r->>'used')::int = 200 AND (r->>'limit')::int = 300 AND r->>'tier' = 'free' AND r->>'unit' = 'seconds', 'first hold';
    a := (r->>'reservation_id')::uuid;
    r := public.reserve_ai_voice_seconds(u, 'transcribe', 101);
    ASSERT NOT (r->>'allowed')::boolean AND (r->>'used')::int = 200 AND r->>'reservation_id' IS NULL, 'hold over the remaining allowance refused';
    r := public.reserve_ai_voice_seconds(u, 'transcribe', 100);
    ASSERT (r->>'allowed')::boolean AND (r->>'used')::int = 300 AND (r->>'remaining')::int = 0, 'hold exactly to the limit admitted';
    b := (r->>'reservation_id')::uuid;
    r := public.reserve_ai_voice_seconds(u, 'chat-audio', 1);
    ASSERT NOT (r->>'allowed')::boolean, 'nothing admitted at the limit';
    SELECT count(*) INTO n FROM public.ai_voice_usage x WHERE x.user_id = u;
    ASSERT n = 2, 'refused holds are not recorded';

    -- reconciliation, replay and the bound
    ASSERT public.settle_ai_voice_seconds(a, 50), 'settle to measured value';
    ASSERT NOT public.settle_ai_voice_seconds(a, 0), 'a settled hold cannot be settled again';
    ASSERT (SELECT x.actual_seconds FROM public.ai_voice_usage x WHERE x.id = a) = 50, 'replayed settle changed nothing';
    ASSERT public.settle_ai_voice_seconds(b, 9999), 'settle above the hold accepted';
    ASSERT (SELECT x.actual_seconds FROM public.ai_voice_usage x WHERE x.id = b) = 100, 'settle is capped at the hold';
    r := public.reserve_ai_voice_seconds(u, 'speech', 150);
    ASSERT (r->>'allowed')::boolean AND (r->>'used')::int = 300, 'settled seconds are returned to the allowance';
    ASSERT public.settle_ai_voice_seconds((r->>'reservation_id')::uuid, 0), 'failed upstream call settles to zero';
    r := public.reserve_ai_voice_seconds(u, 'speech', 150);
    ASSERT (r->>'allowed')::boolean AND (r->>'used')::int = 300, 'zero-settled hold frees its seconds';

    -- monthly boundary
    SELECT * INTO w FROM public.ai_quota_window('utc_month', clock_timestamp());
    INSERT INTO public.ai_voice_usage (user_id, source, reserved_seconds, actual_seconds, created_at)
    VALUES (u2, 'speech', 300, 300, w.window_start - interval '1 microsecond'), (u2, 'speech', 299, NULL, w.window_start);
    r := public.reserve_ai_voice_seconds(u2, 'speech', 1);
    ASSERT (r->>'allowed')::boolean AND (r->>'used')::int = 300, 'last month ignored, first instant of this month counted';

    -- document analyses: 5 a month on the free tier, counted apart from chat
    FOR i IN 1..5 LOOP
      r := public.reserve_ai_quota(u, 'yaj-document');
      ASSERT (r->>'allowed')::boolean AND (r->>'used')::int = i AND (r->>'limit')::int = 5 AND r->>'window' = 'utc_month', 'free document ' || i;
    END LOOP;
    r := public.reserve_ai_quota(u, 'yaj-document');
    ASSERT NOT (r->>'allowed')::boolean AND (r->>'used')::int = 5, 'sixth free document refused';
    r := public.reserve_ai_quota(u, 'ask-yaj');
    ASSERT (r->>'allowed')::boolean AND (r->>'used')::int = 1, 'chat counted separately from documents';

    -- roles
    SET LOCAL ROLE service_role;
    r := public.reserve_ai_voice_seconds(u2, 'speech', 1);
    RESET ROLE;
    ASSERT NOT (r->>'allowed')::boolean, 'service_role can call and the limit holds';
    FOREACH rl IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      EXECUTE format('SET LOCAL ROLE %I', rl);
      denied := false;
      BEGIN PERFORM public.reserve_ai_voice_seconds(u, 'speech', 1); EXCEPTION WHEN insufficient_privilege THEN denied := true; END;
      RESET ROLE;
      ASSERT denied, rl || ' is refused a direct hold';
      EXECUTE format('SET LOCAL ROLE %I', rl);
      denied := false;
      BEGIN PERFORM public.settle_ai_voice_seconds(a, 0); EXCEPTION WHEN insufficient_privilege THEN denied := true; END;
      RESET ROLE;
      ASSERT denied, rl || ' is refused a direct settle';
    END LOOP;

    -- paid tiers and expiry through subscription records, on an uncommitted fixture row only
    SELECT id INTO v_real FROM auth.users ORDER BY created_at LIMIT 1;
    IF v_real IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.user_subscriptions s WHERE s.user_id = v_real)
       AND NOT EXISTS (SELECT 1 FROM public.ai_voice_usage x WHERE x.user_id = v_real) THEN
      INSERT INTO public.user_subscriptions (user_id, plan_type, status, payment_status, start_date, end_date)
      VALUES (v_real, 'pro', 'active', 'paid', now() - interval '60 days', now() - interval '30 days');
      r := public.reserve_ai_voice_seconds(v_real, 'speech', 1);
      ASSERT r->>'tier' = 'free' AND (r->>'limit')::int = 300, 'expired pro record is free';
      r := public.reserve_ai_quota(v_real, 'yaj-document');
      ASSERT r->>'tier' = 'free' AND (r->>'limit')::int = 5, 'expired pro document limit';
      INSERT INTO public.user_subscriptions (user_id, plan_type, status, payment_status, start_date, end_date)
      VALUES (v_real, 'plus', 'active', 'paid', now() - interval '1 hour', now() + interval '1 hour');
      r := public.reserve_ai_voice_seconds(v_real, 'speech', 1800);
      ASSERT (r->>'allowed')::boolean AND r->>'tier' = 'plus' AND (r->>'limit')::int = 3600, 'plus voice limit';
      r := public.reserve_ai_quota(v_real, 'yaj-document');
      ASSERT r->>'tier' = 'plus' AND (r->>'limit')::int = 50, 'plus document limit';
      INSERT INTO public.user_subscriptions (user_id, plan_type, status, payment_status, start_date, end_date)
      VALUES (v_real, 'pro', 'active', 'paid', now() - interval '1 hour', now() + interval '1 hour');
      r := public.reserve_ai_voice_seconds(v_real, 'speech', 1800);
      ASSERT (r->>'allowed')::boolean AND r->>'tier' = 'pro' AND (r->>'limit')::int = 10800, 'pro voice limit';
      r := public.reserve_ai_quota(v_real, 'yaj-document');
      ASSERT r->>'tier' = 'pro' AND (r->>'limit')::int = 150, 'pro document limit';
      UPDATE public.user_subscriptions SET payment_status = 'unpaid' WHERE user_id = v_real;
      r := public.reserve_ai_voice_seconds(v_real, 'speech', 1);
      ASSERT NOT (r->>'allowed')::boolean AND r->>'tier' = 'free' AND (r->>'limit')::int = 300, 'unpaid falls back to free and earlier use still counts';
    ELSE
      RAISE NOTICE 'voice allowance self-test: paid-tier fixture skipped';
    END IF;

    RAISE EXCEPTION 'voice allowance self-test: discard fixtures' USING ERRCODE = 'YQ000';
  EXCEPTION WHEN SQLSTATE 'YQ000' THEN
    NULL;
  END;

  ASSERT NOT EXISTS (SELECT 1 FROM public.ai_voice_usage), 'fixture voice rows rolled back';
  ASSERT NOT EXISTS (SELECT 1 FROM public.ai_usage_events e WHERE e.user_id IN (u, u2)), 'fixture usage rows rolled back';
  ASSERT v_real IS NULL OR NOT EXISTS (SELECT 1 FROM public.user_subscriptions s WHERE s.user_id = v_real AND s.stripe_subscription_id IS NULL AND s.created_at >= now()), 'fixture subscription rows rolled back';
END
$test$;