-- Storage allowance foundation (staged; enforcement is decided by the edge functions and is off by default).
-- Covers objects written through r2-upload / r2-presign from now on. It does not count objects stored before this
-- migration, files in the Supabase "media" bucket, or objects removed outside r2-delete.

CREATE TABLE public.storage_allowance_limits (
  tier text PRIMARY KEY CHECK (tier IN ('free', 'plus', 'pro')),
  max_bytes bigint NOT NULL CHECK (max_bytes > 0)
);
REVOKE ALL ON public.storage_allowance_limits FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.storage_allowance_limits TO service_role;
ALTER TABLE public.storage_allowance_limits ENABLE ROW LEVEL SECURITY;

-- Provisional decimal limits.
INSERT INTO public.storage_allowance_limits (tier, max_bytes) VALUES
  ('free', 500000000), ('plus', 5000000000), ('pro', 20000000000);

CREATE TABLE public.storage_usage_objects (
  object_key text PRIMARY KEY,
  user_id uuid NOT NULL,
  status text NOT NULL CHECK (status IN ('reserved', 'confirmed')),
  reserved_bytes bigint NOT NULL DEFAULT 0 CHECK (reserved_bytes >= 0),
  actual_bytes bigint CHECK (actual_bytes >= 0),
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((status = 'confirmed' AND actual_bytes IS NOT NULL) OR (status = 'reserved' AND expires_at IS NOT NULL))
);
CREATE INDEX storage_usage_objects_user_id_idx ON public.storage_usage_objects (user_id);
REVOKE ALL ON public.storage_usage_objects FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.storage_usage_objects TO service_role;
ALTER TABLE public.storage_usage_objects ENABLE ROW LEVEL SECURITY;

-- Reserves p_bytes for one object. One transaction-scoped advisory lock per account serialises its reservations.
-- Tier and limit are derived here; the caller only says whether to refuse when the limit would be passed.
CREATE FUNCTION public.reserve_storage_bytes(p_user_id uuid, p_key text, p_bytes bigint, p_enforce boolean)
RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_now timestamptz := clock_timestamp();
  v_tier text;
  v_limit bigint;
  v_used bigint;
  v_owner uuid;
  v_allowed boolean := true;
  v_reason text;
  v_rows integer;
BEGIN
  IF p_user_id IS NULL OR p_key IS NULL OR p_key = '' OR p_bytes IS NULL OR p_bytes < 0 OR p_enforce IS NULL THEN
    RAISE EXCEPTION 'storage allowance: invalid reservation' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('yaj-storage:' || p_user_id::text, 0));

  v_tier := public.ai_quota_user_tier(p_user_id, v_now);
  SELECT l.max_bytes INTO v_limit FROM public.storage_allowance_limits l WHERE l.tier = v_tier;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'storage allowance: no limit configured for this tier' USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(sum(CASE WHEN o.status = 'confirmed' THEN o.actual_bytes ELSE o.reserved_bytes END), 0) INTO v_used
  FROM public.storage_usage_objects o
  WHERE o.user_id = p_user_id AND o.object_key <> p_key
    AND (o.status = 'confirmed' OR o.expires_at > v_now);

  SELECT o.user_id INTO v_owner FROM public.storage_usage_objects o WHERE o.object_key = p_key;
  IF v_owner IS NOT NULL AND v_owner <> p_user_id THEN
    v_allowed := false; v_reason := 'key_recorded_for_another_account';
  ELSIF p_enforce AND v_used + p_bytes > v_limit THEN
    v_allowed := false; v_reason := 'allowance_exceeded';
  ELSE
    INSERT INTO public.storage_usage_objects AS o (object_key, user_id, status, reserved_bytes, actual_bytes, expires_at, updated_at)
    VALUES (p_key, p_user_id, 'reserved', p_bytes, NULL, v_now + interval '2 hours', v_now)
    ON CONFLICT (object_key) DO UPDATE
      SET status = 'reserved', reserved_bytes = EXCLUDED.reserved_bytes, actual_bytes = NULL,
          expires_at = EXCLUDED.expires_at, updated_at = EXCLUDED.updated_at
      WHERE o.user_id = EXCLUDED.user_id;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    IF v_rows = 0 THEN
      v_allowed := false; v_reason := 'key_recorded_for_another_account';
    END IF;
  END IF;

  RETURN jsonb_build_object('allowed', v_allowed, 'reason', v_reason, 'tier', v_tier,
                            'limit_bytes', v_limit, 'used_bytes', v_used, 'requested_bytes', p_bytes);
END;
$$;

-- Records the size the storage service reports for an object. Returns false when the key is recorded for another account.
CREATE FUNCTION public.confirm_storage_object(p_user_id uuid, p_key text, p_actual_bytes bigint)
RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_rows integer;
BEGIN
  IF p_user_id IS NULL OR p_key IS NULL OR p_key = '' OR p_actual_bytes IS NULL OR p_actual_bytes < 0 THEN
    RAISE EXCEPTION 'storage allowance: invalid confirmation' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('yaj-storage:' || p_user_id::text, 0));
  INSERT INTO public.storage_usage_objects AS o (object_key, user_id, status, reserved_bytes, actual_bytes, expires_at, updated_at)
  VALUES (p_key, p_user_id, 'confirmed', p_actual_bytes, p_actual_bytes, NULL, clock_timestamp())
  ON CONFLICT (object_key) DO UPDATE
    SET status = 'confirmed', actual_bytes = EXCLUDED.actual_bytes, expires_at = NULL, updated_at = EXCLUDED.updated_at
    WHERE o.user_id = EXCLUDED.user_id;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows > 0;
END;
$$;

-- Frees the space of a deleted (or never written) object. Authorisation happens in the calling endpoint.
CREATE FUNCTION public.release_storage_object(p_key text)
RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_rows integer;
BEGIN
  DELETE FROM public.storage_usage_objects o WHERE o.object_key = p_key;
  GET DIAGNOSTICS v_rows = ROW_COUNT;
  RETURN v_rows > 0;
END;
$$;

REVOKE ALL ON FUNCTION public.reserve_storage_bytes(uuid, text, bigint, boolean) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.confirm_storage_object(uuid, text, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.release_storage_object(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_storage_bytes(uuid, text, bigint, boolean) TO service_role;
GRANT EXECUTE ON FUNCTION public.confirm_storage_object(uuid, text, bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.release_storage_object(text) TO service_role;

-- Self-test. Any failed check aborts this migration. Fixture rows live in a sub-transaction that is always rolled back.
DO $test$
DECLARE
  u uuid := gen_random_uuid();   -- fixture account ids: no auth user, profile or subscription behind them
  u2 uuid := gen_random_uuid();
  r jsonb;
  f text;
BEGIN
  IF (SELECT array_agg(max_bytes ORDER BY max_bytes) FROM public.storage_allowance_limits)
     <> ARRAY[500000000, 5000000000, 20000000000]::bigint[] THEN
    RAISE EXCEPTION 'self-test: limits';
  END IF;

  FOREACH f IN ARRAY ARRAY[
    'public.reserve_storage_bytes(uuid, text, bigint, boolean)',
    'public.confirm_storage_object(uuid, text, bigint)',
    'public.release_storage_object(text)'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE')
       OR NOT has_function_privilege('service_role', f, 'EXECUTE') THEN
      RAISE EXCEPTION 'self-test: function privileges on %', f;
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY['public.storage_allowance_limits', 'public.storage_usage_objects'] LOOP
    IF has_table_privilege('anon', f, 'SELECT') OR has_table_privilege('authenticated', f, 'SELECT')
       OR has_table_privilege('authenticated', f, 'INSERT') OR has_table_privilege('authenticated', f, 'UPDATE')
       OR has_table_privilege('authenticated', f, 'DELETE') OR NOT has_table_privilege('service_role', f, 'SELECT') THEN
      RAISE EXCEPTION 'self-test: table privileges on %', f;
    END IF;
  END LOOP;

  BEGIN
    r := public.reserve_storage_bytes(u, 'selftest/a', 400000000, true);
    IF NOT (r->>'allowed')::boolean OR r->>'tier' <> 'free' OR (r->>'limit_bytes')::bigint <> 500000000 THEN
      RAISE EXCEPTION 'self-test: first reservation %', r;
    END IF;
    r := public.reserve_storage_bytes(u, 'selftest/b', 100000000, true);   -- exactly at the limit
    IF NOT (r->>'allowed')::boolean THEN RAISE EXCEPTION 'self-test: boundary reservation %', r; END IF;
    r := public.reserve_storage_bytes(u, 'selftest/c', 1, true);           -- one byte over
    IF (r->>'allowed')::boolean OR r->>'reason' <> 'allowance_exceeded' THEN RAISE EXCEPTION 'self-test: over limit %', r; END IF;
    IF EXISTS (SELECT 1 FROM public.storage_usage_objects WHERE object_key = 'selftest/c') THEN
      RAISE EXCEPTION 'self-test: refused reservation was recorded';
    END IF;
    r := public.reserve_storage_bytes(u, 'selftest/c', 1, false);          -- log-only mode never refuses
    IF NOT (r->>'allowed')::boolean THEN RAISE EXCEPTION 'self-test: log-only %', r; END IF;
    IF NOT public.release_storage_object('selftest/c') THEN RAISE EXCEPTION 'self-test: release'; END IF;

    r := public.reserve_storage_bytes(u, 'selftest/a', 400000000, true);   -- same key is not counted twice
    IF NOT (r->>'allowed')::boolean OR (r->>'used_bytes')::bigint <> 100000000 THEN RAISE EXCEPTION 'self-test: re-reserve %', r; END IF;

    r := public.reserve_storage_bytes(u2, 'selftest/a', 1, true);          -- another account cannot take the key
    IF (r->>'allowed')::boolean OR r->>'reason' <> 'key_recorded_for_another_account' THEN RAISE EXCEPTION 'self-test: cross-account %', r; END IF;
    IF public.confirm_storage_object(u2, 'selftest/a', 1) THEN RAISE EXCEPTION 'self-test: cross-account confirm'; END IF;

    IF NOT public.confirm_storage_object(u, 'selftest/a', 100000000) THEN RAISE EXCEPTION 'self-test: confirm'; END IF;
    r := public.reserve_storage_bytes(u, 'selftest/d', 300000000, true);   -- actual size replaces the reservation
    IF NOT (r->>'allowed')::boolean OR (r->>'used_bytes')::bigint <> 200000000 THEN RAISE EXCEPTION 'self-test: reconcile %', r; END IF;

    UPDATE public.storage_usage_objects SET expires_at = now() - interval '1 minute' WHERE object_key = 'selftest/d';
    r := public.reserve_storage_bytes(u, 'selftest/e', 300000000, true);   -- expired reservations stop counting
    IF NOT (r->>'allowed')::boolean OR (r->>'used_bytes')::bigint <> 200000000 THEN RAISE EXCEPTION 'self-test: expiry %', r; END IF;

    BEGIN
      PERFORM public.reserve_storage_bytes(u, 'selftest/f', -1, true);
      RAISE EXCEPTION 'self-test: negative size accepted';
    EXCEPTION WHEN invalid_parameter_value THEN NULL;
    END;

    RAISE EXCEPTION 'storage-selftest-rollback' USING ERRCODE = 'P0001';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM <> 'storage-selftest-rollback' THEN RAISE; END IF;
  END;

  IF EXISTS (SELECT 1 FROM public.storage_usage_objects) THEN
    RAISE EXCEPTION 'self-test: fixture rows were not rolled back';
  END IF;
END;
$test$;