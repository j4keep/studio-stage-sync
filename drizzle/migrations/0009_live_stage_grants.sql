-- Server-owned stage state for radio and podcast rooms. Written only through the functions below (service role),
-- which the live-stage edge function calls after verifying the caller. livekit-token reads it to decide publish rights
-- when stage enforcement is switched on. Account ids are plain uuids on purpose (no foreign key to auth.users).

CREATE TABLE public.live_stage_sessions (
  room text PRIMARY KEY CHECK (room ~ '^[a-zA-Z0-9_-]{1,128}$'),
  host_user_id uuid NOT NULL,
  station_id uuid,
  status text NOT NULL DEFAULT 'live' CHECK (status IN ('live', 'ended')),
  started_at timestamptz NOT NULL DEFAULT now(),
  ended_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX live_stage_sessions_host_user_id_idx ON public.live_stage_sessions (host_user_id);
CREATE INDEX live_stage_sessions_station_id_idx ON public.live_stage_sessions (station_id);
REVOKE ALL ON public.live_stage_sessions FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.live_stage_sessions TO service_role;
ALTER TABLE public.live_stage_sessions ENABLE ROW LEVEL SECURITY;

CREATE TABLE public.live_stage_grants (
  room text NOT NULL REFERENCES public.live_stage_sessions (room) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('guest', 'call_in')),
  status text NOT NULL CHECK (status IN ('requested', 'screening', 'active', 'declined', 'revoked')),
  request_id text NOT NULL CHECK (request_id ~ '^[a-zA-Z0-9_-]{1,64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (room, user_id)
);
CREATE INDEX live_stage_grants_room_request_idx ON public.live_stage_grants (room, request_id);
CREATE INDEX live_stage_grants_user_id_idx ON public.live_stage_grants (user_id);
REVOKE ALL ON public.live_stage_grants FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.live_stage_grants TO service_role;
ALTER TABLE public.live_stage_grants ENABLE ROW LEVEL SECURITY;

-- Host opens (or reopens) the session for a room. A radio room belongs to its station owner; any other room
-- belongs to the first account that opens it.
CREATE FUNCTION public.live_stage_open(p_user uuid, p_room text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_station uuid;
  v_owner uuid;
  v_host uuid;
BEGIN
  IF p_user IS NULL OR p_room IS NULL OR p_room !~ '^[a-zA-Z0-9_-]{1,128}$' THEN
    RAISE EXCEPTION 'live stage: invalid request' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('yaj-live-stage:' || p_room, 0));
  IF p_room ~ '^radio-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-' THEN
    v_station := substring(p_room from 7 for 36)::uuid;
    SELECT s.owner_user_id INTO v_owner FROM public.radio_stations s WHERE s.id = v_station;
    IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'room_not_found'); END IF;
    IF v_owner <> p_user THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_host'); END IF;
  END IF;
  SELECT s.host_user_id INTO v_host FROM public.live_stage_sessions s WHERE s.room = p_room;
  IF FOUND THEN
    IF v_host <> p_user THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_host'); END IF;
    UPDATE public.live_stage_sessions s SET status = 'live', ended_at = NULL, updated_at = clock_timestamp()
      WHERE s.room = p_room AND s.status <> 'live';
  ELSE
    INSERT INTO public.live_stage_sessions (room, host_user_id, station_id) VALUES (p_room, p_user, v_station);
  END IF;
  RETURN jsonb_build_object('ok', true, 'host_user_id', p_user);
END;
$$;

-- A signed-in account asks the host for a place on stage. Never grants anything by itself.
CREATE FUNCTION public.live_stage_request(p_user uuid, p_room text, p_kind text, p_request_id text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_host uuid;
  v_status text;
  v_current text;
BEGIN
  IF p_user IS NULL OR p_room IS NULL OR p_kind NOT IN ('guest', 'call_in')
     OR p_request_id IS NULL OR p_request_id !~ '^[a-zA-Z0-9_-]{1,64}$' THEN
    RAISE EXCEPTION 'live stage: invalid request' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('yaj-live-stage:' || p_room, 0));
  SELECT s.host_user_id, s.status INTO v_host, v_status FROM public.live_stage_sessions s WHERE s.room = p_room;
  IF NOT FOUND OR v_status <> 'live' THEN RETURN jsonb_build_object('ok', false, 'reason', 'no_live_session'); END IF;
  IF v_host = p_user THEN RETURN jsonb_build_object('ok', false, 'reason', 'is_host'); END IF;
  SELECT g.status INTO v_current FROM public.live_stage_grants g WHERE g.room = p_room AND g.user_id = p_user;
  IF v_current = 'active' THEN
    RETURN jsonb_build_object('ok', true, 'status', 'active');
  END IF;
  INSERT INTO public.live_stage_grants AS g (room, user_id, kind, status, request_id)
  VALUES (p_room, p_user, p_kind, 'requested', p_request_id)
  ON CONFLICT (room, user_id) DO UPDATE
    SET kind = EXCLUDED.kind, status = 'requested', request_id = EXCLUDED.request_id, updated_at = clock_timestamp();
  RETURN jsonb_build_object('ok', true, 'status', 'requested');
END;
$$;

-- Host decision on one request or one account. The room lock makes the "3 besides the host" count and the admission
-- one step, so simultaneous admissions cannot overfill the stage.
CREATE FUNCTION public.live_stage_decide(p_host uuid, p_room text, p_action text, p_request_id text, p_target uuid)
RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_host uuid;
  v_session_status text;
  g public.live_stage_grants%ROWTYPE;
  v_on_stage integer;
  v_new text;
  v_demoted uuid[] := ARRAY[]::uuid[];
BEGIN
  IF p_host IS NULL OR p_room IS NULL OR p_action NOT IN ('admit', 'screen', 'unscreen', 'decline', 'revoke')
     OR (p_request_id IS NULL AND p_target IS NULL) THEN
    RAISE EXCEPTION 'live stage: invalid request' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('yaj-live-stage:' || p_room, 0));
  SELECT s.host_user_id, s.status INTO v_host, v_session_status FROM public.live_stage_sessions s WHERE s.room = p_room;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'no_live_session'); END IF;
  IF v_host <> p_host THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_host'); END IF;
  IF v_session_status <> 'live' AND p_action IN ('admit', 'screen') THEN
    RETURN jsonb_build_object('ok', false, 'reason', 'no_live_session');
  END IF;

  IF p_target IS NOT NULL THEN
    SELECT * INTO g FROM public.live_stage_grants x WHERE x.room = p_room AND x.user_id = p_target;
  ELSE
    SELECT * INTO g FROM public.live_stage_grants x WHERE x.room = p_room AND x.request_id = p_request_id
      ORDER BY x.updated_at DESC LIMIT 1;
  END IF;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'no_request'); END IF;

  IF p_action = 'admit' THEN
    IF g.status = 'active' THEN
      v_new := 'active';
    ELSIF g.status NOT IN ('requested', 'screening') THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'no_request', 'user_id', g.user_id);
    ELSE
      SELECT count(*) INTO v_on_stage FROM public.live_stage_grants x WHERE x.room = p_room AND x.status = 'active';
      IF v_on_stage >= 3 THEN
        RETURN jsonb_build_object('ok', false, 'reason', 'stage_full', 'user_id', g.user_id);
      END IF;
      v_new := 'active';
    END IF;
  ELSIF p_action = 'screen' THEN
    IF g.kind <> 'call_in' OR g.status NOT IN ('requested', 'screening') THEN
      RETURN jsonb_build_object('ok', false, 'reason', 'no_request', 'user_id', g.user_id);
    END IF;
    WITH d AS (
      UPDATE public.live_stage_grants x SET status = 'requested', updated_at = clock_timestamp()
      WHERE x.room = p_room AND x.status = 'screening' AND x.user_id <> g.user_id RETURNING x.user_id
    ) SELECT COALESCE(array_agg(d.user_id), ARRAY[]::uuid[]) INTO v_demoted FROM d;
    v_new := 'screening';
  ELSIF p_action = 'unscreen' THEN
    v_new := CASE WHEN g.status = 'screening' THEN 'requested' ELSE g.status END;
  ELSIF p_action = 'decline' THEN
    v_new := CASE WHEN g.status IN ('requested', 'screening') THEN 'declined' ELSE g.status END;
  ELSE
    v_new := 'revoked';
  END IF;

  UPDATE public.live_stage_grants x SET status = v_new, updated_at = clock_timestamp()
    WHERE x.room = p_room AND x.user_id = g.user_id AND x.status <> v_new;
  RETURN jsonb_build_object('ok', true, 'user_id', g.user_id, 'kind', g.kind, 'status', v_new, 'demoted', to_jsonb(v_demoted));
END;
$$;

-- Host ends the session: every pass in the room is revoked.
CREATE FUNCTION public.live_stage_end(p_host uuid, p_room text)
RETURNS jsonb
LANGUAGE plpgsql SECURITY INVOKER SET search_path = ''
AS $$
DECLARE
  v_host uuid;
BEGIN
  IF p_host IS NULL OR p_room IS NULL THEN
    RAISE EXCEPTION 'live stage: invalid request' USING ERRCODE = '22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('yaj-live-stage:' || p_room, 0));
  SELECT s.host_user_id INTO v_host FROM public.live_stage_sessions s WHERE s.room = p_room;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'reason', 'no_live_session'); END IF;
  IF v_host <> p_host THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_host'); END IF;
  UPDATE public.live_stage_sessions s SET status = 'ended', ended_at = clock_timestamp(), updated_at = clock_timestamp()
    WHERE s.room = p_room AND s.status <> 'ended';
  UPDATE public.live_stage_grants x SET status = 'revoked', updated_at = clock_timestamp()
    WHERE x.room = p_room AND x.status IN ('requested', 'screening', 'active');
  RETURN jsonb_build_object('ok', true);
END;
$$;

REVOKE ALL ON FUNCTION public.live_stage_open(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.live_stage_request(uuid, text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.live_stage_decide(uuid, text, text, text, uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.live_stage_end(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.live_stage_open(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.live_stage_request(uuid, text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.live_stage_decide(uuid, text, text, text, uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.live_stage_end(uuid, text) TO service_role;

-- Self-test. Any failed check aborts this migration. All fixture rows live in a sub-transaction that is rolled back.
DO $test$
DECLARE
  host uuid := gen_random_uuid();  -- fixture account ids: no auth user or profile behind them
  other uuid := gen_random_uuid();
  u uuid[] := ARRAY[gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid()];
  v_room text := 'pod_selftest_' || replace(gen_random_uuid()::text, '-', '');
  r jsonb;
  f text;
  i integer;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.live_stage_open(uuid, text)', 'public.live_stage_request(uuid, text, text, text)',
    'public.live_stage_decide(uuid, text, text, text, uuid)', 'public.live_stage_end(uuid, text)'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') OR has_function_privilege('authenticated', f, 'EXECUTE')
       OR NOT has_function_privilege('service_role', f, 'EXECUTE') THEN
      RAISE EXCEPTION 'self-test: privileges on %', f;
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY['public.live_stage_sessions', 'public.live_stage_grants'] LOOP
    IF has_table_privilege('anon', f, 'SELECT, INSERT, UPDATE, DELETE')
       OR has_table_privilege('authenticated', f, 'SELECT, INSERT, UPDATE, DELETE') THEN
      RAISE EXCEPTION 'self-test: table privileges on %', f;
    END IF;
  END LOOP;

  BEGIN
    -- Nothing can be requested before the host opens the room.
    r := public.live_stage_request(u[1], v_room, 'guest', 'r1');
    IF (r ->> 'ok')::boolean THEN RAISE EXCEPTION 'self-test: request before open %', r; END IF;

    r := public.live_stage_open(host, v_room);
    IF NOT (r ->> 'ok')::boolean THEN RAISE EXCEPTION 'self-test: open %', r; END IF;
    r := public.live_stage_open(other, v_room);
    IF r ->> 'reason' <> 'not_host' THEN RAISE EXCEPTION 'self-test: second account took the room %', r; END IF;
    r := public.live_stage_open(host, 'radio-' || gen_random_uuid()::text || '-' || gen_random_uuid()::text);
    IF r ->> 'reason' <> 'room_not_found' THEN RAISE EXCEPTION 'self-test: radio room without a station %', r; END IF;

    r := public.live_stage_request(host, v_room, 'guest', 'rh');
    IF r ->> 'reason' <> 'is_host' THEN RAISE EXCEPTION 'self-test: host request %', r; END IF;
    FOR i IN 1..4 LOOP
      r := public.live_stage_request(u[i], v_room, 'guest', 'r' || i);
      IF r ->> 'status' <> 'requested' THEN RAISE EXCEPTION 'self-test: request %', r; END IF;
    END LOOP;
    r := public.live_stage_request(u[5], v_room, 'call_in', 'r5');

    -- Only the host decides; a request alone grants nothing.
    r := public.live_stage_decide(other, v_room, 'admit', 'r1', NULL);
    IF r ->> 'reason' <> 'not_host' THEN RAISE EXCEPTION 'self-test: non-host admitted %', r; END IF;
    r := public.live_stage_decide(u[1], v_room, 'admit', 'r1', NULL);
    IF r ->> 'reason' <> 'not_host' THEN RAISE EXCEPTION 'self-test: self-admission %', r; END IF;
    r := public.live_stage_decide(host, v_room, 'admit', 'unknown', NULL);
    IF r ->> 'reason' <> 'no_request' THEN RAISE EXCEPTION 'self-test: admit without request %', r; END IF;

    -- Host + 3 fills the stage.
    FOR i IN 1..3 LOOP
      r := public.live_stage_decide(host, v_room, 'admit', 'r' || i, NULL);
      IF NOT (r ->> 'ok')::boolean OR (r ->> 'user_id')::uuid <> u[i] THEN RAISE EXCEPTION 'self-test: admit % %', i, r; END IF;
    END LOOP;
    r := public.live_stage_decide(host, v_room, 'admit', 'r4', NULL);
    IF r ->> 'reason' <> 'stage_full' THEN RAISE EXCEPTION 'self-test: fifth person admitted %', r; END IF;
    r := public.live_stage_decide(host, v_room, 'admit', 'r1', NULL);
    IF NOT (r ->> 'ok')::boolean THEN RAISE EXCEPTION 'self-test: re-admit is not idempotent %', r; END IF;

    -- Screening a caller is mic-only state that does not take a stage place, one caller at a time.
    r := public.live_stage_decide(host, v_room, 'screen', 'r4', NULL);
    IF r ->> 'reason' <> 'no_request' THEN RAISE EXCEPTION 'self-test: guest screened as caller %', r; END IF;
    r := public.live_stage_decide(host, v_room, 'screen', 'r5', NULL);
    IF r ->> 'status' <> 'screening' THEN RAISE EXCEPTION 'self-test: screen %', r; END IF;
    r := public.live_stage_decide(host, v_room, 'admit', 'r5', NULL);
    IF r ->> 'reason' <> 'stage_full' THEN RAISE EXCEPTION 'self-test: caller admitted to a full stage %', r; END IF;

    -- Removal frees the place and cannot be undone without a new request.
    r := public.live_stage_decide(host, v_room, 'revoke', NULL, u[2]);
    IF r ->> 'status' <> 'revoked' THEN RAISE EXCEPTION 'self-test: revoke %', r; END IF;
    r := public.live_stage_decide(host, v_room, 'admit', NULL, u[2]);
    IF r ->> 'reason' <> 'no_request' THEN RAISE EXCEPTION 'self-test: removed guest re-admitted without asking %', r; END IF;
    r := public.live_stage_decide(host, v_room, 'admit', 'r5', NULL);
    IF NOT (r ->> 'ok')::boolean OR r ->> 'kind' <> 'call_in' THEN RAISE EXCEPTION 'self-test: caller admit %', r; END IF;
    IF (SELECT count(*) FROM public.live_stage_grants g WHERE g.room = v_room AND g.status = 'active') <> 3 THEN
      RAISE EXCEPTION 'self-test: stage count';
    END IF;
    r := public.live_stage_decide(host, v_room, 'decline', 'r4', NULL);
    IF r ->> 'status' <> 'declined' THEN RAISE EXCEPTION 'self-test: decline %', r; END IF;

    -- Ending revokes every pass and closes the door.
    r := public.live_stage_end(other, v_room);
    IF r ->> 'reason' <> 'not_host' THEN RAISE EXCEPTION 'self-test: non-host ended %', r; END IF;
    r := public.live_stage_end(host, v_room);
    IF EXISTS (SELECT 1 FROM public.live_stage_grants g WHERE g.room = v_room AND g.status IN ('requested', 'screening', 'active'))
       OR (SELECT s.status FROM public.live_stage_sessions s WHERE s.room = v_room) <> 'ended' THEN
      RAISE EXCEPTION 'self-test: end left passes behind';
    END IF;
    r := public.live_stage_request(u[1], v_room, 'guest', 'r1b');
    IF (r ->> 'ok')::boolean THEN RAISE EXCEPTION 'self-test: request after end %', r; END IF;
    r := public.live_stage_decide(host, v_room, 'admit', 'r1', NULL);
    IF (r ->> 'ok')::boolean THEN RAISE EXCEPTION 'self-test: admit after end %', r; END IF;

    RAISE EXCEPTION 'rollback fixture' USING ERRCODE = 'YJ999';
  EXCEPTION WHEN SQLSTATE 'YJ999' THEN NULL;
  END;

  IF EXISTS (SELECT 1 FROM public.live_stage_sessions) OR EXISTS (SELECT 1 FROM public.live_stage_grants) THEN
    RAISE EXCEPTION 'self-test: fixtures leaked';
  END IF;
END;
$test$;