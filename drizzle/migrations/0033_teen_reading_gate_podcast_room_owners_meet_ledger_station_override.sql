-- 1. Teen daily limit also applies to reading social content while signed in.
CREATE OR REPLACE FUNCTION public.yaj_teen_social_read_allowed() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO '' AS $$
DECLARE u uuid:=auth.uid(); lim integer; t timestamptz:=clock_timestamp(); d date; n integer;
BEGIN
 IF u IS NULL THEN RETURN true; END IF;
 SELECT p.daily_social_limit_minutes INTO lim FROM public.account_safety_policies p WHERE p.user_id=u AND p.age_band='teen';
 IF NOT FOUND THEN RETURN true; END IF;
 IF NOT public.yaj_feature_enforced('teen_social_limit',u) THEN RETURN true; END IF;
 lim:=COALESCE(lim,120); d:=(t AT TIME ZONE 'UTC')::date;
 SELECT count(*)::integer INTO n FROM public.social_usage_minutes m
 WHERE m.user_id=u AND m.minute_start>=d::timestamp AT TIME ZONE 'UTC' AND m.minute_start<(d+1)::timestamp AT TIME ZONE 'UTC';
 n:=n+COALESCE((SELECT bl.minutes FROM public.social_usage_baseline bl WHERE bl.user_id=u AND bl.usage_date=d),0);
 IF n>=lim THEN RETURN false; END IF;
 -- Reading only works while the server-side timer is being fed, so viewing time cannot go uncounted.
 RETURN EXISTS(SELECT 1 FROM public.social_usage_minutes m WHERE m.user_id=u AND m.minute_start>=date_trunc('minute',t)-interval '2 minutes');
END $$;
REVOKE ALL ON FUNCTION public.yaj_teen_social_read_allowed() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.yaj_teen_social_read_allowed() TO authenticated, service_role;

CREATE POLICY "Teen daily limit applies to reading" ON public.posts AS RESTRICTIVE FOR SELECT TO authenticated
 USING (user_id = (SELECT auth.uid()) OR (SELECT public.yaj_teen_social_read_allowed()));
CREATE POLICY "Teen daily limit applies to reading" ON public.post_comments AS RESTRICTIVE FOR SELECT TO authenticated
 USING (user_id = (SELECT auth.uid()) OR (SELECT public.yaj_teen_social_read_allowed()));
CREATE POLICY "Teen daily limit applies to reading" ON public.circle_contents AS RESTRICTIVE FOR SELECT TO authenticated
 USING (author_id = (SELECT auth.uid()) OR (SELECT public.yaj_teen_social_read_allowed()));
CREATE POLICY "Teen daily limit applies to reading" ON public.circle_content_comments AS RESTRICTIVE FOR SELECT TO authenticated
 USING (user_id = (SELECT auth.uid()) OR (SELECT public.yaj_teen_social_read_allowed()));

-- 2. Station limit can be exercised on one temporary account without switching it on for members.
ALTER TABLE public.membership_enforcement_overrides DROP CONSTRAINT membership_enforcement_overrides_feature_check;
ALTER TABLE public.membership_enforcement_overrides ADD CONSTRAINT membership_enforcement_overrides_feature_check
 CHECK (feature = ANY (ARRAY['storage_bytes','live_hosting','ai_requests','ai_voice','teen_social_limit','radio_station_count']));
CREATE OR REPLACE FUNCTION public.guard_radio_station_capacity() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE v_decision jsonb;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.owner_user_id IS NOT DISTINCT FROM OLD.owner_user_id THEN RETURN NEW; END IF;
  IF NOT public.yaj_feature_enforced('radio_station_count', NEW.owner_user_id) THEN RETURN NEW; END IF;
  v_decision := public.radio_station_slot_decision(NEW.owner_user_id, true);
  IF NOT (v_decision ->> 'allowed')::boolean THEN
    RAISE EXCEPTION 'radio_station_limit_reached'
      USING ERRCODE = 'P0001',
            DETAIL = format('plan %s allows %s station(s); account has %s', v_decision ->> 'tier', v_decision ->> 'max_stations', v_decision ->> 'used_stations'),
            HINT = 'Upgrade the membership or remove a station.';
  END IF;
  RETURN NEW;
END $$;
CREATE OR REPLACE FUNCTION public.yaj_my_station_capacity() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE u uuid:=auth.uid();
BEGIN
 IF u IS NULL THEN RAISE EXCEPTION 'sign_in_required' USING ERRCODE='28000'; END IF;
 RETURN public.radio_station_slot_decision(u, public.yaj_feature_enforced('radio_station_count',u));
END $$;

-- 3. Podcast rooms get an authoritative owner record, written when the room is created or scheduled.
CREATE TABLE public.podcast_room_owners (
 room text PRIMARY KEY CHECK (room ~ '^pod_[a-zA-Z0-9]{8,64}$'),
 host_user_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX podcast_room_owners_host_idx ON public.podcast_room_owners (host_user_id, created_at);
REVOKE ALL ON public.podcast_room_owners FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.podcast_room_owners TO service_role;
ALTER TABLE public.podcast_room_owners ENABLE ROW LEVEL SECURITY;
INSERT INTO public.podcast_room_owners(room,host_user_id,created_at)
 SELECT e.livekit_room,e.host_user_id,e.created_at FROM public.podcast_episodes e
 WHERE e.livekit_room ~ '^pod_[a-zA-Z0-9]{8,64}$' ON CONFLICT DO NOTHING;
INSERT INTO public.podcast_room_owners(room,host_user_id,created_at)
 SELECT l.room,l.host_user_id,l.started_at FROM public.live_stage_sessions l
 WHERE l.room ~ '^pod_[a-zA-Z0-9]{8,64}$' ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.yaj_podcast_episode_room_owner() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
BEGIN
 IF NEW.livekit_room ~ '^pod_[a-zA-Z0-9]{8,64}$' THEN
  INSERT INTO public.podcast_room_owners(room,host_user_id) VALUES(NEW.livekit_room,NEW.host_user_id) ON CONFLICT DO NOTHING;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER yaj_podcast_episode_room_owner AFTER INSERT OR UPDATE OF livekit_room ON public.podcast_episodes
 FOR EACH ROW EXECUTE FUNCTION public.yaj_podcast_episode_room_owner();

CREATE OR REPLACE FUNCTION public.yaj_register_podcast_room(p_host uuid, p_room text) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE v_owner uuid; n integer;
BEGIN
 IF p_host IS NULL OR p_room IS NULL OR p_room !~ '^pod_[a-zA-Z0-9]{8,64}$' THEN RETURN jsonb_build_object('ok',false,'reason','invalid_room'); END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('yaj-live-stage:'||p_room,0));
 SELECT o.host_user_id INTO v_owner FROM public.podcast_room_owners o WHERE o.room=p_room;
 IF FOUND THEN RETURN jsonb_build_object('ok',v_owner=p_host,'reason',CASE WHEN v_owner=p_host THEN NULL ELSE 'not_host' END); END IF;
 SELECT count(*) INTO n FROM public.podcast_room_owners o WHERE o.host_user_id=p_host AND o.created_at>now()-interval '1 day';
 IF n>=200 THEN RETURN jsonb_build_object('ok',false,'reason','too_many_rooms'); END IF;
 INSERT INTO public.podcast_room_owners(room,host_user_id) VALUES(p_room,p_host);
 RETURN jsonb_build_object('ok',true);
END $$;
REVOKE ALL ON FUNCTION public.yaj_register_podcast_room(uuid,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.yaj_register_podcast_room(uuid,text) TO service_role;
REVOKE ALL ON FUNCTION public.yaj_podcast_episode_room_owner() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.live_stage_open(p_user uuid, p_room text) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE v_station uuid; v_owner uuid; v_host uuid;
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
  ELSIF p_room ~ '^pod_[a-zA-Z0-9]{8,64}$' THEN
    -- the recorded owner of a podcast room is its only host
    SELECT o.host_user_id INTO v_owner FROM public.podcast_room_owners o WHERE o.room = p_room;
    IF FOUND AND v_owner <> p_user THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_host'); END IF;
  ELSIF p_room ~ '^meet_stage_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    IF substring(p_room from 12)::uuid <> p_user THEN RETURN jsonb_build_object('ok', false, 'reason', 'not_host'); END IF;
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
END $$;

-- 4. Meet stages join the shared hosting ledger; podcast rooms need their owner record there.
CREATE OR REPLACE FUNCTION public.yaj_budgeted_stage_open(p_host uuid, p_room text) RETURNS jsonb
LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE b jsonb; s jsonb; owner_id uuid; station_id uuid; reusable boolean:=false;
BEGIN
 IF p_host IS NULL OR p_room IS NULL OR p_room !~ '^[a-zA-Z0-9_-]{1,128}$' THEN RAISE EXCEPTION 'invalid_host_request'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('broadcast-host:'||p_host::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('yaj-live-stage:'||p_room,0));
 IF p_room ~ '^radio-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
   station_id:=substring(p_room from 7 for 36)::uuid;
   SELECT r.owner_user_id INTO owner_id FROM public.radio_stations r WHERE r.id=station_id;
 ELSIF p_room ~ '^(circle_|cexcl_|cexclinv_|user_)' THEN
   SELECT c.host_user_id INTO owner_id FROM public.circle_live_sessions c WHERE c.room=p_room AND c.status='live' ORDER BY c.started_at DESC LIMIT 1;
 ELSIF p_room ~ '^pod_[a-zA-Z0-9]{8,64}$' THEN
   SELECT o.host_user_id INTO owner_id FROM public.podcast_room_owners o WHERE o.room=p_room;
   IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','room_not_found'); END IF;
 ELSIF p_room ~ '^meet_stage_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
   -- a Meet stage keeps one name per host; it may open again only after the previous broadcast is fully settled,
   -- which is after every join pass issued for it has expired
   owner_id:=substring(p_room from 12)::uuid; reusable:=true;
 ELSE RETURN jsonb_build_object('ok',false,'reason','unsupported_broadcast_room');
 END IF;
 IF owner_id IS DISTINCT FROM p_host THEN RETURN jsonb_build_object('ok',false,'reason','not_host'); END IF;
 IF reusable THEN
   IF EXISTS(SELECT 1 FROM public.broadcast_host_sessions x WHERE x.room=p_room AND x.closing_at IS NOT NULL AND x.ended_at IS NULL) THEN
     RETURN jsonb_build_object('ok',false,'reason','previous_broadcast_expiring');
   END IF;
 ELSE
   IF EXISTS(SELECT 1 FROM public.broadcast_host_sessions x WHERE x.room=p_room AND (x.ended_at IS NOT NULL OR x.closing_at IS NOT NULL)) THEN
     RETURN jsonb_build_object('ok',false,'reason','room_already_closed');
   END IF;
   IF EXISTS(SELECT 1 FROM public.live_stage_sessions l WHERE l.room=p_room AND l.status='ended') THEN
     RETURN jsonb_build_object('ok',false,'reason','room_already_closed');
   END IF;
 END IF;
 b:=public.broadcast_host_reserve(p_host,p_room);
 IF b->>'allowed' IS DISTINCT FROM 'true' THEN RETURN jsonb_build_object('ok',false,'reason',b->>'reason','resets_at',b->'resets_at'); END IF;
 s:=public.live_stage_open(p_host,p_room);
 IF s->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'stage_open_failed'; END IF;
 RETURN s||b;
END $$;

-- 5. YAJ TV live is retired: no new live sessions can be started.
REVOKE INSERT, UPDATE, DELETE ON public.yajtv_live_sessions FROM anon, authenticated;
COMMENT ON TABLE public.yajtv_live_sessions IS 'DEPRECATED: YAJ TV live is retired; kept for history only. New sessions cannot be started and livekit-token refuses yajtv_ rooms.';