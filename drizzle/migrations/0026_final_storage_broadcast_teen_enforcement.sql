-- 0026: corrections and completion for 0024/0025. Explicit definitions, no string patching.

-- ===== per-account, expiring enforcement overrides (isolated test accounts only) =====
CREATE TABLE public.membership_enforcement_overrides(
  user_id uuid NOT NULL,
  feature text NOT NULL CHECK (feature IN ('storage_bytes','live_hosting','ai_requests','ai_voice','teen_social_limit')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, feature)
);
GRANT ALL ON public.membership_enforcement_overrides TO service_role;
ALTER TABLE public.membership_enforcement_overrides ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.membership_enforcement DROP CONSTRAINT membership_enforcement_feature_check;
ALTER TABLE public.membership_enforcement ADD CONSTRAINT membership_enforcement_feature_check
  CHECK (feature IN ('radio_station_count','storage_bytes','teen_social_limit'));
INSERT INTO public.membership_enforcement(feature,enforced) VALUES ('teen_social_limit',true);

CREATE FUNCTION public.yaj_enforcement_override(p_user uuid,p_feature text)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT EXISTS(SELECT 1 FROM public.membership_enforcement_overrides x
                WHERE x.user_id=p_user AND x.feature=p_feature AND x.expires_at>clock_timestamp())
$$;
REVOKE ALL ON FUNCTION public.yaj_enforcement_override(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.yaj_enforcement_override(uuid,text) TO service_role;

CREATE FUNCTION public.yaj_feature_enforced(p_feature text,p_user uuid)
RETURNS boolean LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT EXISTS(SELECT 1 FROM public.membership_enforcement m WHERE m.feature=p_feature AND m.enforced)
      OR public.yaj_enforcement_override(p_user,p_feature)
$$;
REVOKE ALL ON FUNCTION public.yaj_feature_enforced(text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.yaj_feature_enforced(text,uuid) TO service_role;

-- ===== storage ledger =====
ALTER TABLE public.storage_usage_objects ADD COLUMN url_expires_at timestamptz;
COMMENT ON COLUMN public.storage_usage_objects.url_expires_at IS 'Latest moment an issued signed upload link for this key can still start a write.';

-- What one ledger row costs: while a signed link can still be used the larger of stored and signed size, otherwise
-- the stored size once confirmed, and the held size for anything still pending (pending holds never lapse).
CREATE FUNCTION public.yaj_r2_row_charge(p_status text,p_reserved bigint,p_actual bigint,p_url timestamptz,p_at timestamptz)
RETURNS bigint LANGUAGE sql IMMUTABLE SET search_path='' AS $$
  SELECT CASE WHEN p_status='confirmed' AND (p_url IS NULL OR p_url<=p_at) THEN p_actual
              ELSE greatest(COALESCE(p_actual,0),p_reserved) END
$$;
REVOKE ALL ON FUNCTION public.yaj_r2_row_charge(text,bigint,bigint,timestamptz,timestamptz) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.yaj_r2_row_charge(text,bigint,bigint,timestamptz,timestamptz) TO service_role;

CREATE FUNCTION public.yaj_r2_charged_bytes(p_user uuid,p_except_key text)
RETURNS bigint LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT COALESCE(sum(public.yaj_r2_row_charge(o.status,o.reserved_bytes,o.actual_bytes,o.url_expires_at,clock_timestamp())),0)::bigint
  FROM public.storage_usage_objects o
  WHERE o.user_id=p_user AND (p_except_key IS NULL OR o.object_key<>p_except_key)
$$;
REVOKE ALL ON FUNCTION public.yaj_r2_charged_bytes(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.yaj_r2_charged_bytes(uuid,text) TO service_role;

DROP FUNCTION public.reserve_storage_bytes(uuid,text,bigint,boolean);
CREATE FUNCTION public.reserve_storage_bytes(p_user_id uuid,p_key text,p_bytes bigint,p_enforce boolean,p_signed boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SET search_path='' AS $$
DECLARE
  v_now timestamptz; v_tier text; v_limit bigint; v_other bigint; v_prior bigint:=0; v_hold bigint:=0; v_new bigint;
  v_enf boolean; o public.storage_usage_objects%ROWTYPE; v_found boolean; v_allowed boolean:=true; v_reason text;
BEGIN
  IF p_user_id IS NULL OR p_key IS NULL OR p_key='' OR p_bytes IS NULL OR p_bytes<0 OR p_enforce IS NULL THEN
    RAISE EXCEPTION 'storage allowance: invalid reservation' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('yaj-storage:'||p_user_id::text,0));
  v_now:=clock_timestamp();
  v_tier:=public.ai_quota_user_tier(p_user_id,v_now);
  SELECT l.max_bytes INTO v_limit FROM public.storage_allowance_limits l WHERE l.tier=v_tier;
  IF NOT FOUND THEN RAISE EXCEPTION 'storage allowance: no limit configured for this tier' USING ERRCODE='22023'; END IF;
  v_enf:=p_enforce OR public.yaj_feature_enforced('storage_bytes',p_user_id);
  SELECT * INTO o FROM public.storage_usage_objects x WHERE x.object_key=p_key FOR UPDATE;
  v_found:=FOUND;
  v_other:=public.yaj_r2_charged_bytes(p_user_id,p_key)+public.yaj_supabase_storage_bytes(p_user_id);
  IF v_found AND o.user_id<>p_user_id THEN
    v_allowed:=false; v_reason:='key_recorded_for_another_account';
  ELSE
    IF v_found THEN
      v_prior:=public.yaj_r2_row_charge(o.status,o.reserved_bytes,o.actual_bytes,o.url_expires_at,v_now);
      -- an earlier pending write or a still usable signed link keeps its size held: two outstanding writes are charged at the larger
      IF o.status='reserved' OR (o.url_expires_at IS NOT NULL AND o.url_expires_at>v_now) THEN v_hold:=o.reserved_bytes; END IF;
    END IF;
    v_new:=greatest(p_bytes,v_hold,COALESCE(o.actual_bytes,0));
    IF v_enf AND v_new>v_prior AND v_other+v_new>v_limit THEN
      v_allowed:=false; v_reason:='allowance_exceeded';
    ELSE
      INSERT INTO public.storage_usage_objects AS x(object_key,user_id,status,reserved_bytes,actual_bytes,expires_at,url_expires_at,updated_at)
      VALUES(p_key,p_user_id,'reserved',greatest(p_bytes,v_hold),NULL,v_now+interval '2 hours',
             CASE WHEN p_signed IS TRUE THEN v_now+interval '65 minutes' END,v_now)
      ON CONFLICT(object_key) DO UPDATE
        SET status='reserved',reserved_bytes=EXCLUDED.reserved_bytes,expires_at=EXCLUDED.expires_at,updated_at=EXCLUDED.updated_at,
            url_expires_at=CASE WHEN EXCLUDED.url_expires_at IS NULL THEN x.url_expires_at
                                ELSE greatest(COALESCE(x.url_expires_at,EXCLUDED.url_expires_at),EXCLUDED.url_expires_at) END
        WHERE x.user_id=EXCLUDED.user_id;
    END IF;
  END IF;
  RETURN jsonb_build_object('allowed',v_allowed,'reason',v_reason,'tier',v_tier,'limit_bytes',v_limit,
                            'used_bytes',v_other,'requested_bytes',p_bytes,'enforced',v_enf);
END $$;
REVOKE ALL ON FUNCTION public.reserve_storage_bytes(uuid,text,bigint,boolean,boolean) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.reserve_storage_bytes(uuid,text,bigint,boolean,boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.confirm_storage_object(p_user_id uuid,p_key text,p_actual_bytes bigint)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
DECLARE v_rows integer;
BEGIN
  IF p_user_id IS NULL OR p_key IS NULL OR p_key='' OR p_actual_bytes IS NULL OR p_actual_bytes<0 THEN
    RAISE EXCEPTION 'storage allowance: invalid confirmation' USING ERRCODE='22023';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('yaj-storage:'||p_user_id::text,0));
  INSERT INTO public.storage_usage_objects AS o(object_key,user_id,status,reserved_bytes,actual_bytes,expires_at,updated_at)
  VALUES(p_key,p_user_id,'confirmed',p_actual_bytes,p_actual_bytes,NULL,clock_timestamp())
  ON CONFLICT(object_key) DO UPDATE
    SET status='confirmed',actual_bytes=EXCLUDED.actual_bytes,expires_at=NULL,updated_at=EXCLUDED.updated_at,
        reserved_bytes=CASE WHEN o.url_expires_at IS NOT NULL AND o.url_expires_at>clock_timestamp()
                            THEN greatest(o.reserved_bytes,EXCLUDED.actual_bytes) ELSE EXCLUDED.actual_bytes END
    WHERE o.user_id=EXCLUDED.user_id;
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  RETURN v_rows>0;
END $$;

-- Releasing never frees space while a signed link for the key can still start a write.
CREATE OR REPLACE FUNCTION public.release_storage_object(p_key text)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
DECLARE v_user uuid; v_rows integer;
BEGIN
  SELECT o.user_id INTO v_user FROM public.storage_usage_objects o WHERE o.object_key=p_key;
  IF NOT FOUND THEN RETURN false; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('yaj-storage:'||v_user::text,0));
  UPDATE public.storage_usage_objects o SET status='reserved',actual_bytes=NULL,expires_at=o.url_expires_at,updated_at=clock_timestamp()
  WHERE o.object_key=p_key AND o.url_expires_at IS NOT NULL AND o.url_expires_at>clock_timestamp();
  IF FOUND THEN RETURN false; END IF;
  DELETE FROM public.storage_usage_objects o WHERE o.object_key=p_key;
  GET DIAGNOSTICS v_rows=ROW_COUNT;
  RETURN v_rows>0;
END $$;

-- Reconciliation worker: rows whose every signed link expired at least 6 hours ago (in-flight margin), and
-- server-written rows that stayed pending past their window.
CREATE FUNCTION public.yaj_storage_reconcile_due(p_limit integer)
RETURNS TABLE(object_key text,user_id uuid) LANGUAGE sql STABLE SET search_path='' AS $$
  SELECT o.object_key,o.user_id FROM public.storage_usage_objects o
  WHERE (o.url_expires_at IS NOT NULL AND o.url_expires_at+interval '6 hours'<clock_timestamp())
     OR (o.url_expires_at IS NULL AND o.status='reserved' AND o.expires_at<clock_timestamp())
  ORDER BY o.updated_at LIMIT least(greatest(COALESCE(p_limit,50),1),200)
$$;
REVOKE ALL ON FUNCTION public.yaj_storage_reconcile_due(integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.yaj_storage_reconcile_due(integer) TO service_role;

CREATE FUNCTION public.yaj_storage_reconcile_apply(p_key text,p_found boolean,p_bytes bigint)
RETURNS text LANGUAGE plpgsql SET search_path='' AS $$
DECLARE v_user uuid; o public.storage_usage_objects%ROWTYPE; t timestamptz;
BEGIN
  IF p_key IS NULL OR p_found IS NULL OR (p_found AND (p_bytes IS NULL OR p_bytes<0)) THEN
    RAISE EXCEPTION 'storage reconcile: invalid result' USING ERRCODE='22023';
  END IF;
  SELECT x.user_id INTO v_user FROM public.storage_usage_objects x WHERE x.object_key=p_key;
  IF NOT FOUND THEN RETURN 'gone'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('yaj-storage:'||v_user::text,0));
  SELECT * INTO o FROM public.storage_usage_objects x WHERE x.object_key=p_key FOR UPDATE;
  IF NOT FOUND THEN RETURN 'gone'; END IF;
  t:=clock_timestamp();
  IF NOT ((o.url_expires_at IS NOT NULL AND o.url_expires_at+interval '6 hours'<t)
       OR (o.url_expires_at IS NULL AND o.status='reserved' AND o.expires_at<t)) THEN RETURN 'not_due'; END IF;
  IF p_found THEN
    UPDATE public.storage_usage_objects x SET status='confirmed',actual_bytes=p_bytes,reserved_bytes=p_bytes,expires_at=NULL,url_expires_at=NULL,updated_at=t
    WHERE x.object_key=p_key;
    RETURN 'confirmed';
  END IF;
  DELETE FROM public.storage_usage_objects x WHERE x.object_key=p_key;
  RETURN 'released';
END $$;
REVOKE ALL ON FUNCTION public.yaj_storage_reconcile_apply(text,boolean,bigint) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.yaj_storage_reconcile_apply(text,boolean,bigint) TO service_role;

CREATE OR REPLACE FUNCTION public.yaj_my_extended_usage()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid:=auth.uid(); t timestamptz:=statement_timestamp(); tier_name text;
 voice_used bigint; voice_limit integer; r2_used bigint; sb_used bigint; storage_limit bigint;
 station_used bigint; station_limit integer; station_enforced boolean; month_start timestamptz; month_end timestamptz;
BEGIN
 IF u IS NULL THEN RAISE EXCEPTION 'sign_in_required' USING ERRCODE='28000'; END IF;
 tier_name:=public.ai_quota_user_tier(u,t);
 SELECT w.window_start,w.window_end INTO month_start,month_end FROM public.ai_quota_window('utc_month',t) w;
 SELECT max_seconds INTO STRICT voice_limit FROM public.ai_voice_limits WHERE tier=tier_name;
 SELECT COALESCE(sum(COALESCE(actual_seconds,reserved_seconds)),0) INTO voice_used
 FROM public.ai_voice_usage WHERE user_id=u AND created_at>=month_start AND created_at<month_end;
 SELECT max_bytes INTO STRICT storage_limit FROM public.storage_allowance_limits WHERE tier=tier_name;
 sb_used:=public.yaj_supabase_storage_bytes(u);
 r2_used:=public.yaj_r2_charged_bytes(u,NULL);
 SELECT count(*) INTO station_used FROM public.radio_stations WHERE owner_user_id=u;
 SELECT max_stations INTO STRICT station_limit FROM public.broadcast_limits WHERE tier=tier_name;
 SELECT enforced INTO station_enforced FROM public.membership_enforcement WHERE feature='radio_station_count';
 RETURN jsonb_build_object('tier',tier_name,'as_of',t,
 'voice',jsonb_build_object('used_seconds',voice_used,'limit_seconds',voice_limit,'resets_at',month_end),
 'storage',jsonb_build_object('recorded_bytes',sb_used+r2_used,'supabase_bytes',sb_used,'r2_recorded_bytes',r2_used,'limit_bytes',storage_limit,'inventory_complete',false),
 'stations',jsonb_build_object('used',station_used,'limit',station_limit,'enforced',COALESCE(station_enforced,false)));
END $$;

-- Direct Cloud uploads. The storage service first writes a row without a size (its permission check) and writes the
-- real size only after the bytes are stored, so the size check has to accept a missing size and judge the real one.
CREATE OR REPLACE FUNCTION public.yaj_guard_cloud_storage_capacity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid; n bigint:=0; prior bigint:=0; used bigint; lim bigint; r2 bigint; sized boolean:=false;
BEGIN
 IF NEW.bucket_id NOT IN ('media','private-resumes') THEN RETURN NEW; END IF;
 -- writes without a member as owner come only from the trusted backend
 IF NEW.owner_id IS NULL OR NEW.owner_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN NEW; END IF;
 u:=NEW.owner_id::uuid;
 IF NOT public.yaj_feature_enforced('storage_bytes',u) THEN RETURN NEW; END IF;
 IF NEW.metadata->>'size' ~ '^[0-9]{1,18}$' THEN n:=(NEW.metadata->>'size')::bigint; sized:=true; END IF;
 IF TG_OP='UPDATE' THEN
  IF OLD.owner_id IS NOT DISTINCT FROM NEW.owner_id AND OLD.metadata->>'size' ~ '^[0-9]{1,18}$' THEN prior:=(OLD.metadata->>'size')::bigint; END IF;
  -- metadata-only changes and shrinking stay possible for an account over its limit
  IF OLD.owner_id IS NOT DISTINCT FROM NEW.owner_id AND n<=prior THEN RETURN NEW; END IF;
 ELSE
  SELECT COALESCE(sum((x.metadata->>'size')::bigint),0) INTO prior FROM storage.objects x
  WHERE x.bucket_id=NEW.bucket_id AND x.name=NEW.name AND x.owner_id=NEW.owner_id AND x.metadata->>'size' ~ '^[0-9]{1,18}$';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('yaj-storage:'||u::text,0));
 SELECT max_bytes INTO STRICT lim FROM public.storage_allowance_limits WHERE tier=public.ai_quota_user_tier(u,clock_timestamp());
 used:=public.yaj_supabase_storage_bytes(u);
 r2:=public.yaj_r2_charged_bytes(u,NULL);
 IF used-prior+r2+n>lim OR (NOT sized AND prior=0 AND used+r2>=lim) THEN
  RAISE EXCEPTION 'storage_allowance_exceeded' USING ERRCODE='P0001',HINT='This account has used all of its storage space.';
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.yaj_guard_cloud_storage_capacity() FROM PUBLIC,anon,authenticated;

-- ===== live hosting ledger =====
ALTER TABLE public.broadcast_host_sessions ADD COLUMN host_absent_at timestamptz;
CREATE INDEX IF NOT EXISTS broadcast_host_sessions_room_idx ON public.broadcast_host_sessions(room);
CREATE INDEX IF NOT EXISTS broadcast_host_sessions_open_idx ON public.broadcast_host_sessions(expires_at) WHERE ended_at IS NULL;

-- Charge up to the moment the broadcast was closed, not until the worker finishes its quarantine.
CREATE OR REPLACE FUNCTION public.broadcast_host_finish(p_host uuid,p_room text,p_session uuid)
RETURNS boolean LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('broadcast-host:'||p_host::text,0));
 UPDATE public.broadcast_host_sessions
 SET ended_at=greatest(started_at,least(COALESCE(closing_at,clock_timestamp()),expires_at)),disconnected_at=clock_timestamp()
 WHERE host_id=p_host AND room=p_room AND id=p_session AND ended_at IS NULL;
 RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION public.yaj_budgeted_stage_open(p_host uuid,p_room text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE b jsonb; s jsonb; owner_id uuid; station_id uuid;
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
   -- podcast rooms have no record of their own: the first signed-in opener of a never-used name hosts it, once
   SELECT l.host_user_id INTO owner_id FROM public.live_stage_sessions l WHERE l.room=p_room;
   owner_id:=COALESCE(owner_id,p_host);
 ELSE RETURN jsonb_build_object('ok',false,'reason','unsupported_broadcast_room');
 END IF;
 IF owner_id IS DISTINCT FROM p_host THEN RETURN jsonb_build_object('ok',false,'reason','not_host'); END IF;
 IF EXISTS(SELECT 1 FROM public.broadcast_host_sessions x WHERE x.room=p_room AND (x.ended_at IS NOT NULL OR x.closing_at IS NOT NULL)) THEN
   RETURN jsonb_build_object('ok',false,'reason','room_already_closed');
 END IF;
 IF EXISTS(SELECT 1 FROM public.live_stage_sessions l WHERE l.room=p_room AND l.status='ended') THEN
   RETURN jsonb_build_object('ok',false,'reason','room_already_closed');
 END IF;
 b:=public.broadcast_host_reserve(p_host,p_room);
 IF b->>'allowed' IS DISTINCT FROM 'true' THEN RETURN jsonb_build_object('ok',false,'reason',b->>'reason','resets_at',b->'resets_at'); END IF;
 s:=public.live_stage_open(p_host,p_room);
 IF s->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'stage_open_failed'; END IF;
 RETURN s||b;
END $$;

-- A plan that ended or was downgraded during a broadcast shortens it to what the current plan still allows.
CREATE FUNCTION public.yaj_broadcast_clamp_expiry()
RETURNS integer LANGUAGE plpgsql SET search_path='' AS $$
DECLARE s record; t timestamptz; a timestamptz; b timestamptz; lim integer; used bigint; n integer:=0;
BEGIN
 FOR s IN SELECT x.id,x.host_id FROM public.broadcast_host_sessions x WHERE x.ended_at IS NULL AND x.closing_at IS NULL LOOP
  PERFORM pg_advisory_xact_lock(hashtextextended('broadcast-host:'||s.host_id::text,0));
  t:=clock_timestamp();
  SELECT w.window_start,w.window_end INTO a,b FROM public.ai_quota_window('utc_month',t) w;
  SELECT l.max_live_host_seconds_month INTO STRICT lim FROM public.broadcast_limits l WHERE l.tier=public.ai_quota_user_tier(s.host_id,t);
  SELECT COALESCE(sum(ceil(extract(epoch FROM least(COALESCE(x.ended_at,x.expires_at),x.expires_at,b)-greatest(x.started_at,a)))),0)::bigint INTO used
  FROM public.broadcast_host_sessions x WHERE x.host_id=s.host_id AND x.id<>s.id AND x.started_at<b AND least(COALESCE(x.ended_at,x.expires_at),x.expires_at)>a;
  UPDATE public.broadcast_host_sessions x
  SET expires_at=greatest(x.started_at+interval '1 second',least(b,greatest(x.started_at,a)+greatest(lim-used,0)*interval '1 second'))
  WHERE x.id=s.id AND x.ended_at IS NULL AND x.closing_at IS NULL
    AND least(b,greatest(x.started_at,a)+greatest(lim-used,0)*interval '1 second')<x.expires_at;
  IF FOUND THEN n:=n+1; END IF;
 END LOOP;
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.yaj_broadcast_clamp_expiry() FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.yaj_broadcast_clamp_expiry() TO service_role;

-- ===== teen daily social limit, enforced where the write happens =====
CREATE FUNCTION public.yaj_guard_teen_social_write()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid:=auth.uid(); t timestamptz; d date; lim integer; parent uuid; n integer;
BEGIN
 IF u IS NULL THEN RETURN NEW; END IF;
 SELECT p.daily_social_limit_minutes,p.parent_account_id INTO lim,parent
 FROM public.account_safety_policies p WHERE p.user_id=u AND p.age_band='teen';
 IF NOT FOUND THEN RETURN NEW; END IF;
 IF NOT public.yaj_feature_enforced('teen_social_limit',u) THEN RETURN NEW; END IF;
 IF TG_TABLE_NAME='messages' AND parent IS NOT NULL THEN
  IF EXISTS(SELECT 1 FROM public.conversation_participants cp WHERE cp.conversation_id=NEW.conversation_id AND cp.user_id=parent) THEN RETURN NEW; END IF;
 END IF;
 lim:=COALESCE(lim,120);
 PERFORM pg_advisory_xact_lock(hashtextextended('social-usage:'||u::text,0));
 t:=clock_timestamp(); d:=(t AT TIME ZONE 'UTC')::date;
 SELECT count(*)::integer INTO n FROM public.social_usage_minutes m
 WHERE m.user_id=u AND m.minute_start>=d::timestamp AT TIME ZONE 'UTC' AND m.minute_start<(d+1)::timestamp AT TIME ZONE 'UTC';
 n:=n+COALESCE((SELECT bl.minutes FROM public.social_usage_baseline bl WHERE bl.user_id=u AND bl.usage_date=d),0);
 IF n>=lim THEN
  RAISE EXCEPTION 'social_time_limit_reached' USING ERRCODE='P0001',HINT='Daily social time is used up. It resets at 00:00 UTC.';
 END IF;
 -- activity through any path counts as an active minute, also when the app's own timer is bypassed
 INSERT INTO public.social_usage_minutes VALUES(u,date_trunc('minute',t)) ON CONFLICT DO NOTHING;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.yaj_guard_teen_social_write() FROM PUBLIC,anon,authenticated;

DO $$
DECLARE tb text;
BEGIN
 FOREACH tb IN ARRAY ARRAY['posts','post_comments','post_reactions','likes','messages','circle_contents','circle_content_comments',
   'circle_content_likes','tv_posts','tv_post_comments','tv_post_likes','battle_comments','battle_votes','circle_live_comments',
   'yajtv_live_comments','game_live_comments'] LOOP
  EXECUTE format('CREATE TRIGGER yaj_teen_social_limit BEFORE INSERT ON public.%I FOR EACH ROW EXECUTE FUNCTION public.yaj_guard_teen_social_write()',tb);
 END LOOP;
END $$;