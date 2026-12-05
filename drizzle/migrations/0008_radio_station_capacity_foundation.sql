-- Radio station capacity foundation (staged; enforcement is OFF until membership_enforcement says otherwise).
-- Station count is authoritative: it is the number of public.radio_stations rows owned by the account.
-- Live hosting hours are recorded as provisional limits only. Nothing measures live time on the server yet
-- (session start/end rows and station heartbeats are written by browsers), so they are neither counted nor enforced.

CREATE TABLE public.broadcast_limits (
  tier text PRIMARY KEY CHECK (tier IN ('free', 'plus', 'pro')),
  max_stations integer NOT NULL CHECK (max_stations >= 0),
  max_live_host_seconds_month integer NOT NULL CHECK (max_live_host_seconds_month >= 0)
);
REVOKE ALL ON public.broadcast_limits FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.broadcast_limits TO service_role;
ALTER TABLE public.broadcast_limits ENABLE ROW LEVEL SECURITY;
COMMENT ON COLUMN public.broadcast_limits.max_live_host_seconds_month IS
  'Provisional. Not measured and not enforced: no server-side record of live hosting time exists yet.';

-- Provisional limits: stations 0 / 1 / 3, live hosting 2 / 20 / 60 hours per UTC calendar month.
INSERT INTO public.broadcast_limits (tier, max_stations, max_live_host_seconds_month) VALUES
  ('free', 0, 7200), ('plus', 1, 72000), ('pro', 3, 216000);

CREATE TABLE public.membership_enforcement (
  feature text PRIMARY KEY CHECK (feature IN ('radio_station_count')),
  enforced boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON public.membership_enforcement FROM PUBLIC, anon, authenticated;
GRANT SELECT, UPDATE ON public.membership_enforcement TO service_role;
ALTER TABLE public.membership_enforcement ENABLE ROW LEVEL SECURITY;
INSERT INTO public.membership_enforcement (feature, enforced) VALUES ('radio_station_count', false);

CREATE INDEX IF NOT EXISTS radio_stations_owner_user_id_idx ON public.radio_stations (owner_user_id);

-- Says whether p_owner may own one more station. One transaction-scoped advisory lock per account serialises the
-- count and the insert that follows it in the same transaction. Tier and limit are derived here.
CREATE FUNCTION public.radio_station_slot_decision(p_owner uuid, p_enforce boolean)
RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_tier text;
  v_limit integer;
  v_used integer;
BEGIN
  IF p_owner IS NULL OR p_enforce IS NULL THEN
    RAISE EXCEPTION 'radio station capacity: invalid request' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('yaj-radio-stations:' || p_owner::text, 0));
  v_tier := public.ai_quota_user_tier(p_owner, clock_timestamp());
  SELECT l.max_stations INTO v_limit FROM public.broadcast_limits l WHERE l.tier = v_tier;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'radio station capacity: no limit configured for this tier' USING ERRCODE = '22023';
  END IF;
  SELECT count(*) INTO v_used FROM public.radio_stations s WHERE s.owner_user_id = p_owner;
  RETURN jsonb_build_object('allowed', (NOT p_enforce) OR v_used < v_limit, 'tier', v_tier,
                            'max_stations', v_limit, 'used_stations', v_used, 'enforced', p_enforce);
END;
$$;
REVOKE ALL ON FUNCTION public.radio_station_slot_decision(uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.radio_station_slot_decision(uuid, boolean) TO service_role;

-- Runs as its owner because the account creating a station cannot read the limits or the switch.
CREATE FUNCTION public.guard_radio_station_capacity()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''
AS $$
DECLARE
  v_enforced boolean;
  v_decision jsonb;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.owner_user_id IS NOT DISTINCT FROM OLD.owner_user_id THEN
    RETURN NEW;
  END IF;
  SELECT e.enforced INTO v_enforced FROM public.membership_enforcement e WHERE e.feature = 'radio_station_count';
  IF NOT COALESCE(v_enforced, false) THEN
    RETURN NEW;
  END IF;
  v_decision := public.radio_station_slot_decision(NEW.owner_user_id, true);
  IF NOT (v_decision ->> 'allowed')::boolean THEN
    RAISE EXCEPTION 'radio_station_limit_reached'
      USING ERRCODE = 'P0001',
            DETAIL = format('plan %s allows %s station(s); account has %s',
                            v_decision ->> 'tier', v_decision ->> 'max_stations', v_decision ->> 'used_stations'),
            HINT = 'Upgrade the membership or remove a station.';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_radio_station_capacity() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER radio_station_capacity_guard
  BEFORE INSERT OR UPDATE OF owner_user_id ON public.radio_stations
  FOR EACH ROW EXECUTE FUNCTION public.guard_radio_station_capacity();

-- Self-test. Any failed check aborts this migration. Fixture work happens in sub-transactions that are rolled back.
DO $test$
DECLARE
  u uuid := gen_random_uuid();   -- fixture account id: no auth user, profile, station or subscription behind it
  r jsonb;
  k bigint := hashtextextended('yaj-radio-stations:' || u::text, 0);
  outcome text;
  stations_before bigint;
BEGIN
  SELECT count(*) INTO stations_before FROM public.radio_stations;

  IF (SELECT array_agg(max_stations ORDER BY max_stations) FROM public.broadcast_limits) <> ARRAY[0, 1, 3]
     OR (SELECT array_agg(max_live_host_seconds_month ORDER BY max_stations) FROM public.broadcast_limits) <> ARRAY[7200, 72000, 216000]
     OR (SELECT max_stations FROM public.broadcast_limits WHERE tier = 'plus') <> 1
     OR (SELECT max_stations FROM public.broadcast_limits WHERE tier = 'pro') <> 3 THEN
    RAISE EXCEPTION 'self-test: limits';
  END IF;
  IF (SELECT enforced FROM public.membership_enforcement WHERE feature = 'radio_station_count') IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'self-test: enforcement must start off';
  END IF;

  IF has_function_privilege('anon', 'public.radio_station_slot_decision(uuid, boolean)', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.radio_station_slot_decision(uuid, boolean)', 'EXECUTE')
     OR NOT has_function_privilege('service_role', 'public.radio_station_slot_decision(uuid, boolean)', 'EXECUTE')
     OR has_function_privilege('anon', 'public.guard_radio_station_capacity()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.guard_radio_station_capacity()', 'EXECUTE') THEN
    RAISE EXCEPTION 'self-test: function privileges';
  END IF;
  IF has_table_privilege('anon', 'public.broadcast_limits', 'SELECT')
     OR has_table_privilege('authenticated', 'public.broadcast_limits', 'SELECT')
     OR has_table_privilege('anon', 'public.membership_enforcement', 'SELECT')
     OR has_table_privilege('authenticated', 'public.membership_enforcement', 'SELECT, INSERT, UPDATE, DELETE') THEN
    RAISE EXCEPTION 'self-test: table privileges';
  END IF;

  -- Not enforcing: always allowed, free tier, nothing owned.
  r := public.radio_station_slot_decision(u, false);
  IF NOT (r ->> 'allowed')::boolean OR r ->> 'tier' <> 'free' OR (r ->> 'used_stations')::int <> 0 THEN
    RAISE EXCEPTION 'self-test: log-only decision %', r;
  END IF;
  -- The decision holds the per-account lock for the rest of the transaction.
  IF NOT EXISTS (SELECT 1 FROM pg_locks l WHERE l.locktype = 'advisory' AND l.pid = pg_backend_pid() AND l.objsubid = 1
                 AND ((l.classid::bigint << 32) | l.objid::bigint) = k AND l.granted) THEN
    RAISE EXCEPTION 'self-test: per-account lock not held';
  END IF;
  -- Enforcing: a free account (limit 0) is refused.
  r := public.radio_station_slot_decision(u, true);
  IF (r ->> 'allowed')::boolean OR (r ->> 'max_stations')::int <> 0 THEN
    RAISE EXCEPTION 'self-test: enforced decision %', r;
  END IF;

  -- Trigger with the switch off: the insert passes the guard and only stops at the account foreign key.
  BEGIN
    INSERT INTO public.radio_stations (owner_user_id, name) VALUES (u, 'self-test fixture');
    outcome := 'inserted';
    RAISE EXCEPTION 'rollback fixture' USING ERRCODE = 'YJ999';
  EXCEPTION
    WHEN foreign_key_violation THEN outcome := 'passed_guard';
    WHEN SQLSTATE 'YJ999' THEN NULL;
  END;
  IF outcome NOT IN ('passed_guard', 'inserted') THEN
    RAISE EXCEPTION 'self-test: guard blocked while off (%)', outcome;
  END IF;

  -- Trigger with the switch on (inside a rolled-back sub-transaction): the free fixture is refused by the guard.
  outcome := NULL;
  BEGIN
    UPDATE public.membership_enforcement SET enforced = true WHERE feature = 'radio_station_count';
    BEGIN
      INSERT INTO public.radio_stations (owner_user_id, name) VALUES (u, 'self-test fixture');
      outcome := 'inserted';
    EXCEPTION
      WHEN foreign_key_violation THEN outcome := 'passed_guard';
      WHEN raise_exception THEN
        IF SQLERRM = 'radio_station_limit_reached' THEN outcome := 'refused'; ELSE RAISE; END IF;
    END;
    RAISE EXCEPTION 'rollback fixture' USING ERRCODE = 'YJ999';
  EXCEPTION WHEN SQLSTATE 'YJ999' THEN NULL;
  END;
  IF outcome IS DISTINCT FROM 'refused' THEN
    RAISE EXCEPTION 'self-test: guard did not refuse while on (%)', outcome;
  END IF;

  IF (SELECT enforced FROM public.membership_enforcement WHERE feature = 'radio_station_count') IS DISTINCT FROM false
     OR (SELECT count(*) FROM public.radio_stations) <> stations_before THEN
    RAISE EXCEPTION 'self-test: fixtures leaked';
  END IF;
END;
$test$;