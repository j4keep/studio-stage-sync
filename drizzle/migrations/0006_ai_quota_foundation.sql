-- AI quota foundation. Enforcement is opt-in per endpoint in supabase/functions/_shared/ai-guard.ts and is off by default.
-- Counting unit: requests admitted to an endpoint (rows in ai_usage_events), including requests whose upstream AI call later fails.
-- Requests refused for quota are not recorded. Voice and document minute quotas are NOT covered here.

CREATE TABLE public.ai_quota_limits (
  feature text NOT NULL,
  tier text NOT NULL CHECK (tier IN ('free', 'plus', 'pro')),
  window_kind text NOT NULL CHECK (window_kind IN ('utc_day', 'utc_month')),
  max_requests integer NOT NULL CHECK (max_requests >= 0),
  PRIMARY KEY (feature, tier)
);
REVOKE ALL ON public.ai_quota_limits FROM PUBLIC;
REVOKE ALL ON public.ai_quota_limits FROM anon;
REVOKE ALL ON public.ai_quota_limits FROM authenticated;
GRANT SELECT ON public.ai_quota_limits TO service_role;
ALTER TABLE public.ai_quota_limits ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE public.ai_quota_limits IS 'Provisional AI request-count limits per feature and tier. Rows double as the feature allowlist for reserve_ai_quota. Backend only.';

INSERT INTO public.ai_quota_limits (feature, tier, window_kind, max_requests) VALUES
  ('ask-yaj', 'free', 'utc_day', 10),
  ('ask-yaj', 'plus', 'utc_day', 75),
  ('ask-yaj', 'pro', 'utc_day', 200),
  ('yaj-image', 'free', 'utc_month', 3),
  ('yaj-image', 'plus', 'utc_month', 30),
  ('yaj-image', 'pro', 'utc_month', 100),
  ('yaj-jobs-ai', 'free', 'utc_month', 3),
  ('yaj-jobs-ai', 'plus', 'utc_month', 30),
  ('yaj-jobs-ai', 'pro', 'utc_month', 100);

CREATE INDEX IF NOT EXISTS ai_usage_events_user_feature_created_idx ON public.ai_usage_events (user_id, feature, created_at);
CREATE INDEX IF NOT EXISTS user_subscriptions_user_id_idx ON public.user_subscriptions (user_id);

-- Tier of one subscription record at a point in time. Anything not an active, paid plus/pro record with valid dates is free.
CREATE FUNCTION public.ai_quota_subscription_tier(
  p_plan_type text, p_status text, p_payment_status text,
  p_start timestamptz, p_end timestamptz, p_at timestamptz
) RETURNS text
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT CASE
    WHEN p_plan_type IN ('plus', 'pro')
     AND p_status = 'active'
     AND p_payment_status = 'paid'
     AND p_start IS NOT NULL AND p_end IS NOT NULL AND p_at IS NOT NULL
     AND p_start <= p_at AND p_end > p_at
    THEN p_plan_type
    ELSE 'free'
  END
$$;

-- Highest tier across an account's subscription records; free when there is none.
CREATE FUNCTION public.ai_quota_user_tier(p_user_id uuid, p_at timestamptz) RETURNS text
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT CASE COALESCE(max(
           CASE public.ai_quota_subscription_tier(s.plan_type, s.status, s.payment_status, s.start_date, s.end_date, p_at)
             WHEN 'pro' THEN 2 WHEN 'plus' THEN 1 ELSE 0 END), 0)
         WHEN 2 THEN 'pro' WHEN 1 THEN 'plus' ELSE 'free' END
  FROM public.user_subscriptions s
  WHERE s.user_id = p_user_id
$$;

-- UTC day or UTC calendar month containing p_at, as [window_start, window_end).
CREATE FUNCTION public.ai_quota_window(
  p_window_kind text, p_at timestamptz,
  OUT window_start timestamptz, OUT window_end timestamptz
)
LANGUAGE sql IMMUTABLE SECURITY INVOKER SET search_path = ''
AS $$
  SELECT x.t AT TIME ZONE 'UTC', (x.t + x.i) AT TIME ZONE 'UTC'
  FROM (
    SELECT CASE p_window_kind
             WHEN 'utc_day' THEN date_trunc('day', p_at AT TIME ZONE 'UTC')
             WHEN 'utc_month' THEN date_trunc('month', p_at AT TIME ZONE 'UTC')
           END AS t,
           CASE p_window_kind
             WHEN 'utc_day' THEN interval '1 day'
             WHEN 'utc_month' THEN interval '1 month'
           END AS i
  ) x
$$;

-- Atomic reservation: serialised per account and feature, tier and limit derived here, never taken from the caller.
CREATE FUNCTION public.reserve_ai_quota(p_user_id uuid, p_feature text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_now timestamptz;
  v_tier text;
  v_kind text;
  v_limit integer;
  v_start timestamptz;
  v_end timestamptz;
  v_used integer;
  v_allowed boolean;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'ai quota: user id is required' USING ERRCODE = '22004';
  END IF;
  IF p_feature IS NULL OR NOT EXISTS (SELECT 1 FROM public.ai_quota_limits l WHERE l.feature = p_feature) THEN
    RAISE EXCEPTION 'ai quota: feature is not on the allowlist' USING ERRCODE = '22023';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('ai_quota:' || p_user_id::text || ':' || p_feature, 0));

  v_now := pg_catalog.clock_timestamp();
  v_tier := public.ai_quota_user_tier(p_user_id, v_now);

  SELECT l.window_kind, l.max_requests INTO v_kind, v_limit
  FROM public.ai_quota_limits l
  WHERE l.feature = p_feature AND l.tier = v_tier;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ai quota: no limit configured for this feature and tier' USING ERRCODE = '22023';
  END IF;

  SELECT w.window_start, w.window_end INTO v_start, v_end
  FROM public.ai_quota_window(v_kind, v_now) w;

  SELECT count(*) INTO v_used
  FROM public.ai_usage_events e
  WHERE e.user_id = p_user_id AND e.feature = p_feature
    AND e.created_at >= v_start AND e.created_at < v_end;

  v_allowed := v_used < v_limit;
  IF v_allowed THEN
    INSERT INTO public.ai_usage_events (user_id, feature, created_at) VALUES (p_user_id, p_feature, v_now);
    v_used := v_used + 1;
  END IF;

  RETURN jsonb_build_object(
    'allowed', v_allowed,
    'feature', p_feature,
    'tier', v_tier,
    'unit', 'requests',
    'window', v_kind,
    'limit', v_limit,
    'used', v_used,
    'remaining', greatest(v_limit - v_used, 0),
    'window_start', v_start,
    'resets_at', v_end
  );
END
$$;
COMMENT ON FUNCTION public.reserve_ai_quota(uuid, text) IS 'Backend only. Reserves one request against the account''s quota for an allowlisted feature and records it in ai_usage_events when allowed. Counts admitted requests, including ones whose upstream call later fails.';

REVOKE ALL ON FUNCTION public.ai_quota_subscription_tier(text, text, text, timestamptz, timestamptz, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ai_quota_user_tier(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.ai_quota_window(text, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.reserve_ai_quota(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ai_quota_subscription_tier(text, text, text, timestamptz, timestamptz, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.ai_quota_user_tier(uuid, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.ai_quota_window(text, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.reserve_ai_quota(uuid, text) TO service_role;

-- Self-test. Any failed check aborts this migration. Fixture rows live in a sub-transaction that is always rolled back.
DO $test$
DECLARE
  u uuid := gen_random_uuid();   -- fixture account ids: no auth user or profile behind them
  u2 uuid := gen_random_uuid();
  v_real uuid;
  t0 timestamptz := '2026-06-15 12:00:00+00';
  r jsonb;
  w record;
  n integer;
  i integer;
  denied boolean;
  fn text;
  rl text;
BEGIN
  IF current_setting('plpgsql.check_asserts') <> 'on' THEN
    RAISE EXCEPTION 'ai quota self-test: assertions are disabled';
  END IF;

  -- tier of a single record
  ASSERT public.ai_quota_subscription_tier('pro', 'active', 'paid', t0 - interval '1 day', t0 + interval '1 day', t0) = 'pro', 'pro active paid';
  ASSERT public.ai_quota_subscription_tier('plus', 'active', 'paid', t0 - interval '1 day', t0 + interval '1 day', t0) = 'plus', 'plus active paid';
  ASSERT public.ai_quota_subscription_tier('pro', 'active', 'paid', t0, t0 + interval '1 day', t0) = 'pro', 'starts exactly now';
  ASSERT public.ai_quota_subscription_tier('pro', 'active', 'paid', t0 + interval '1 microsecond', t0 + interval '1 day', t0) = 'free', 'not started';
  ASSERT public.ai_quota_subscription_tier('pro', 'active', 'paid', t0 - interval '1 day', t0, t0) = 'free', 'ends exactly now';
  ASSERT public.ai_quota_subscription_tier('pro', 'active', 'paid', t0 - interval '1 day', t0 + interval '1 microsecond', t0) = 'pro', 'ends just after now';
  ASSERT public.ai_quota_subscription_tier('pro', 'active', 'paid', t0 - interval '2 day', t0 - interval '1 day', t0) = 'free', 'expired';
  ASSERT public.ai_quota_subscription_tier('pro', 'active', 'paid', t0 - interval '1 day', NULL, t0) = 'free', 'no end date';
  ASSERT public.ai_quota_subscription_tier('pro', 'active', 'paid', NULL, t0 + interval '1 day', t0) = 'free', 'no start date';
  ASSERT public.ai_quota_subscription_tier('pro', 'active', 'unpaid', t0 - interval '1 day', t0 + interval '1 day', t0) = 'free', 'unpaid';
  ASSERT public.ai_quota_subscription_tier('pro', 'active', 'past_due', t0 - interval '1 day', t0 + interval '1 day', t0) = 'free', 'past due';
  ASSERT public.ai_quota_subscription_tier('pro', 'active', NULL, t0 - interval '1 day', t0 + interval '1 day', t0) = 'free', 'payment unknown';
  ASSERT public.ai_quota_subscription_tier('pro', 'canceled', 'paid', t0 - interval '1 day', t0 + interval '1 day', t0) = 'free', 'canceled';
  ASSERT public.ai_quota_subscription_tier('pro', 'expired', 'paid', t0 - interval '1 day', t0 + interval '1 day', t0) = 'free', 'status expired';
  ASSERT public.ai_quota_subscription_tier('verified_plus', 'active', 'paid', t0 - interval '1 day', t0 + interval '1 day', t0) = 'free', 'unknown plan';
  ASSERT public.ai_quota_subscription_tier(NULL, 'active', 'paid', t0 - interval '1 day', t0 + interval '1 day', t0) = 'free', 'null plan';
  ASSERT public.ai_quota_user_tier(u, clock_timestamp()) = 'free', 'no subscription defaults to free';

  -- window boundaries
  SELECT * INTO w FROM public.ai_quota_window('utc_day', '2026-12-05 23:59:59.999999+00');
  ASSERT w.window_start = '2026-12-05 00:00:00+00' AND w.window_end = '2026-12-06 00:00:00+00', 'last instant of UTC day';
  SELECT * INTO w FROM public.ai_quota_window('utc_day', '2026-12-06 00:00:00+00');
  ASSERT w.window_start = '2026-12-06 00:00:00+00' AND w.window_end = '2026-12-07 00:00:00+00', 'first instant of UTC day';
  SELECT * INTO w FROM public.ai_quota_window('utc_day', '2026-12-05 20:30:00-05');
  ASSERT w.window_start = '2026-12-06 00:00:00+00', 'day is UTC, not local';
  SELECT * INTO w FROM public.ai_quota_window('utc_month', '2026-12-31 23:59:59.999999+00');
  ASSERT w.window_start = '2026-12-01 00:00:00+00' AND w.window_end = '2027-01-01 00:00:00+00', 'last instant of UTC month and year';
  SELECT * INTO w FROM public.ai_quota_window('utc_month', '2027-01-01 00:00:00+00');
  ASSERT w.window_start = '2027-01-01 00:00:00+00' AND w.window_end = '2027-02-01 00:00:00+00', 'first instant of UTC month';
  SELECT * INTO w FROM public.ai_quota_window('utc_month', '2028-02-29 12:00:00+00');
  ASSERT w.window_start = '2028-02-01 00:00:00+00' AND w.window_end = '2028-03-01 00:00:00+00', 'leap month';
  SELECT * INTO w FROM public.ai_quota_window('utc_month', '2026-11-30 19:30:00-05');
  ASSERT w.window_start = '2026-12-01 00:00:00+00', 'month is UTC, not local';
  SELECT * INTO w FROM public.ai_quota_window('hour', t0);
  ASSERT w.window_start IS NULL AND w.window_end IS NULL, 'unknown window kind';

  -- feature allowlist and required account
  denied := false;
  BEGIN PERFORM public.reserve_ai_quota(u, 'yaj-voice'); EXCEPTION WHEN SQLSTATE '22023' THEN denied := true; END;
  ASSERT denied, 'feature outside allowlist rejected';
  denied := false;
  BEGIN PERFORM public.reserve_ai_quota(u, NULL); EXCEPTION WHEN SQLSTATE '22023' THEN denied := true; END;
  ASSERT denied, 'null feature rejected';
  denied := false;
  BEGIN PERFORM public.reserve_ai_quota(NULL, 'ask-yaj'); EXCEPTION WHEN SQLSTATE '22004' THEN denied := true; END;
  ASSERT denied, 'null account rejected';

  -- static privileges
  FOREACH fn IN ARRAY ARRAY[
    'public.reserve_ai_quota(uuid, text)',
    'public.ai_quota_user_tier(uuid, timestamptz)',
    'public.ai_quota_window(text, timestamptz)',
    'public.ai_quota_subscription_tier(text, text, text, timestamptz, timestamptz, timestamptz)'
  ] LOOP
    ASSERT NOT has_function_privilege('anon', fn, 'EXECUTE'), 'anon cannot execute ' || fn;
    ASSERT NOT has_function_privilege('authenticated', fn, 'EXECUTE'), 'authenticated cannot execute ' || fn;
    ASSERT has_function_privilege('service_role', fn, 'EXECUTE'), 'service_role can execute ' || fn;
  END LOOP;
  ASSERT NOT (SELECT p.prosecdef FROM pg_catalog.pg_proc p WHERE p.oid = 'public.reserve_ai_quota(uuid, text)'::regprocedure), 'security invoker';
  ASSERT NOT has_table_privilege('anon', 'public.ai_quota_limits', 'SELECT')
     AND NOT has_table_privilege('authenticated', 'public.ai_quota_limits', 'SELECT'), 'limits hidden from clients';

  BEGIN
    -- free monthly image limit: 3 admitted, 4th refused and not recorded
    FOR i IN 1..3 LOOP
      r := public.reserve_ai_quota(u, 'yaj-image');
      ASSERT (r->>'allowed')::boolean AND (r->>'used')::int = i AND r->>'tier' = 'free'
         AND (r->>'limit')::int = 3 AND r->>'window' = 'utc_month', 'free image request ' || i;
    END LOOP;
    r := public.reserve_ai_quota(u, 'yaj-image');
    ASSERT NOT (r->>'allowed')::boolean AND (r->>'used')::int = 3 AND (r->>'remaining')::int = 0, 'free image 4th refused';
    SELECT count(*) INTO n FROM public.ai_usage_events e WHERE e.user_id = u AND e.feature = 'yaj-image';
    ASSERT n = 3, 'refused request is not recorded and admitted ones are recorded once';

    -- features are counted separately
    r := public.reserve_ai_quota(u, 'yaj-jobs-ai');
    ASSERT (r->>'allowed')::boolean AND (r->>'used')::int = 1 AND (r->>'limit')::int = 3 AND r->>'window' = 'utc_month', 'jobs counted separately';

    -- daily boundary: rows just before today's UTC start are ignored, rows exactly at the start count
    SELECT * INTO w FROM public.ai_quota_window('utc_day', clock_timestamp());
    INSERT INTO public.ai_usage_events (user_id, feature, created_at)
      SELECT u, 'ask-yaj', w.window_start - interval '1 microsecond' FROM generate_series(1, 10);
    INSERT INTO public.ai_usage_events (user_id, feature, created_at)
      SELECT u, 'ask-yaj', w.window_start FROM generate_series(1, 9);
    r := public.reserve_ai_quota(u, 'ask-yaj');
    ASSERT (r->>'allowed')::boolean AND (r->>'used')::int = 10 AND (r->>'limit')::int = 10 AND r->>'window' = 'utc_day', 'free chat 10th admitted';
    r := public.reserve_ai_quota(u, 'ask-yaj');
    ASSERT NOT (r->>'allowed')::boolean AND (r->>'used')::int = 10, 'free chat 11th refused';

    -- monthly boundary: last month's requests do not count
    SELECT * INTO w FROM public.ai_quota_window('utc_month', clock_timestamp());
    INSERT INTO public.ai_usage_events (user_id, feature, created_at)
      SELECT u2, 'yaj-image', w.window_start - interval '1 microsecond' FROM generate_series(1, 3);
    r := public.reserve_ai_quota(u2, 'yaj-image');
    ASSERT (r->>'allowed')::boolean AND (r->>'used')::int = 1, 'previous month ignored';

    -- the trusted backend role can reserve; client roles cannot
    SET LOCAL ROLE service_role;
    r := public.reserve_ai_quota(u2, 'yaj-jobs-ai');
    RESET ROLE;
    ASSERT (r->>'allowed')::boolean, 'service_role can reserve';

    FOREACH rl IN ARRAY ARRAY['anon', 'authenticated'] LOOP
      EXECUTE format('SET LOCAL ROLE %I', rl);
      denied := false;
      BEGIN PERFORM public.reserve_ai_quota(u, 'yaj-jobs-ai'); EXCEPTION WHEN insufficient_privilege THEN denied := true; END;
      RESET ROLE;
      ASSERT denied, rl || ' is refused a direct reservation';
    END LOOP;

    -- paid tiers through subscription records, on an uncommitted fixture row only
    SELECT id INTO v_real FROM auth.users ORDER BY created_at LIMIT 1;
    IF v_real IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.user_subscriptions s WHERE s.user_id = v_real) THEN
      INSERT INTO public.user_subscriptions (user_id, plan_type, status, payment_status, start_date, end_date)
      VALUES (v_real, 'pro', 'active', 'paid', now() - interval '60 days', now() - interval '30 days');
      ASSERT public.ai_quota_user_tier(v_real, clock_timestamp()) = 'free', 'expired pro record is free';
      INSERT INTO public.user_subscriptions (user_id, plan_type, status, payment_status, start_date, end_date)
      VALUES (v_real, 'plus', 'active', 'paid', now() - interval '1 hour', now() + interval '1 hour');
      ASSERT public.ai_quota_user_tier(v_real, clock_timestamp()) = 'plus', 'active paid plus beats expired pro';
      r := public.reserve_ai_quota(v_real, 'ask-yaj');
      ASSERT r->>'tier' = 'plus' AND (r->>'limit')::int = 75, 'plus chat limit';
      r := public.reserve_ai_quota(v_real, 'yaj-image');
      ASSERT r->>'tier' = 'plus' AND (r->>'limit')::int = 30, 'plus image limit';
      INSERT INTO public.user_subscriptions (user_id, plan_type, status, payment_status, start_date, end_date)
      VALUES (v_real, 'pro', 'active', 'paid', now() - interval '1 hour', now() + interval '1 hour');
      r := public.reserve_ai_quota(v_real, 'ask-yaj');
      ASSERT r->>'tier' = 'pro' AND (r->>'limit')::int = 200, 'pro chat limit';
      r := public.reserve_ai_quota(v_real, 'yaj-jobs-ai');
      ASSERT r->>'tier' = 'pro' AND (r->>'limit')::int = 100, 'pro jobs limit';
      UPDATE public.user_subscriptions SET payment_status = 'unpaid' WHERE user_id = v_real;
      r := public.reserve_ai_quota(v_real, 'ask-yaj');
      ASSERT r->>'tier' = 'free' AND (r->>'limit')::int = 10, 'unpaid falls back to free';
    ELSE
      RAISE NOTICE 'ai quota self-test: paid-tier fixture skipped';
    END IF;

    RAISE EXCEPTION 'ai quota self-test: discard fixtures' USING ERRCODE = 'YQ000';
  EXCEPTION WHEN SQLSTATE 'YQ000' THEN
    NULL;
  END;

  ASSERT NOT EXISTS (SELECT 1 FROM public.ai_usage_events e WHERE e.user_id IN (u, u2)), 'fixture usage rows rolled back';
  ASSERT v_real IS NULL OR NOT EXISTS (SELECT 1 FROM public.user_subscriptions s WHERE s.user_id = v_real AND s.stripe_subscription_id IS NULL AND s.created_at >= now()), 'fixture subscription rows rolled back';
END
$test$;