-- Hosting reservations use server timestamps, not browser counters.
-- A host may have one active budgeted room. Unclosed rooms consume their reserved window.
-- End at UTC month boundary; a subsequent session receives the new month's allowance.
CREATE TABLE public.broadcast_host_sessions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 host_id uuid NOT NULL,
 room text NOT NULL CHECK(room ~ '^[a-zA-Z0-9_-]{1,128}$'),
 started_at timestamptz NOT NULL,
 expires_at timestamptz NOT NULL,
 ended_at timestamptz,
 disconnected_at timestamptz,
 CHECK(expires_at>started_at),
 CHECK(ended_at IS NULL OR ended_at>=started_at)
);
CREATE INDEX broadcast_host_sessions_account_idx ON public.broadcast_host_sessions(host_id,started_at);
CREATE UNIQUE INDEX broadcast_host_sessions_one_open ON public.broadcast_host_sessions(host_id) WHERE ended_at IS NULL;
CREATE UNIQUE INDEX broadcast_host_sessions_room_open ON public.broadcast_host_sessions(room) WHERE ended_at IS NULL;
ALTER TABLE public.broadcast_host_sessions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.broadcast_host_sessions FROM PUBLIC,anon,authenticated;
GRANT SELECT,INSERT,UPDATE ON public.broadcast_host_sessions TO service_role;
CREATE FUNCTION public.broadcast_host_reserve(p_host uuid,p_room text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE t timestamptz; a timestamptz; b timestamptz; lim integer; used bigint; remaining bigint; s public.broadcast_host_sessions%ROWTYPE;
BEGIN
 IF p_host IS NULL OR p_room IS NULL OR p_room !~ '^[a-zA-Z0-9_-]{1,128}$' THEN RAISE EXCEPTION 'invalid_host_request'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('broadcast-host:'||p_host::text,0));
 t:=clock_timestamp();
 SELECT w.window_start,w.window_end INTO a,b FROM public.ai_quota_window('utc_month',t) w;
 SELECT max_live_host_seconds_month INTO STRICT lim FROM public.broadcast_limits WHERE tier=public.ai_quota_user_tier(p_host,t);
 -- Do not release expired room locks until the termination worker confirms disconnection.
 SELECT * INTO s FROM public.broadcast_host_sessions WHERE host_id=p_host AND ended_at IS NULL;
 IF FOUND THEN
  IF s.expires_at<=t THEN RETURN jsonb_build_object('allowed',false,'reason','previous_broadcast_expiring'); END IF;
  IF s.room<>p_room THEN RETURN jsonb_build_object('allowed',false,'reason','another_broadcast_active'); END IF;
  RETURN jsonb_build_object('allowed',true,'expires_at',s.expires_at,'session_id',s.id);
 END IF;
 SELECT COALESCE(sum(ceil(extract(epoch FROM least(COALESCE(ended_at,expires_at),expires_at,b)-greatest(started_at,a)))),0)::bigint INTO used
 FROM public.broadcast_host_sessions WHERE host_id=p_host AND started_at<b AND least(COALESCE(ended_at,expires_at),expires_at)>a;
 remaining:=greatest(lim-used,0);
 IF remaining=0 THEN RETURN jsonb_build_object('allowed',false,'reason','hosting_allowance_exhausted','resets_at',b); END IF;
 INSERT INTO public.broadcast_host_sessions(host_id,room,started_at,expires_at)
 VALUES(p_host,p_room,t,least(b,t+remaining*interval '1 second')) RETURNING * INTO s;
 RETURN jsonb_build_object('allowed',true,'expires_at',s.expires_at,'session_id',s.id);
END $$;
CREATE FUNCTION public.broadcast_host_finish(p_host uuid,p_room text,p_session uuid)
RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('broadcast-host:'||p_host::text,0));
 UPDATE public.broadcast_host_sessions SET ended_at=least(clock_timestamp(),expires_at),disconnected_at=clock_timestamp()
 WHERE host_id=p_host AND room=p_room AND id=p_session AND ended_at IS NULL;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION public.broadcast_host_reserve(uuid,text),public.broadcast_host_finish(uuid,text,uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.broadcast_host_reserve(uuid,text),public.broadcast_host_finish(uuid,text,uuid) TO service_role;
CREATE FUNCTION public.yaj_my_hosting_usage() RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid:=auth.uid(); t timestamptz:=statement_timestamp(); a timestamptz; b timestamptz; lim integer; used bigint;
BEGIN
 IF u IS NULL THEN RAISE EXCEPTION 'sign_in_required'; END IF;
 SELECT w.window_start,w.window_end INTO a,b FROM public.ai_quota_window('utc_month',t) w;
 SELECT max_live_host_seconds_month INTO STRICT lim FROM public.broadcast_limits WHERE tier=public.ai_quota_user_tier(u,t);
 SELECT COALESCE(sum(ceil(extract(epoch FROM least(COALESCE(ended_at,t),expires_at,b)-greatest(started_at,a)))),0)::bigint INTO used
 FROM public.broadcast_host_sessions WHERE host_id=u AND started_at<least(t,b) AND least(COALESCE(ended_at,t),expires_at)>a;
 RETURN jsonb_build_object('used_seconds',used,'limit_seconds',lim,'remaining_seconds',greatest(lim-used,0),'resets_at',b);
END $$;
REVOKE ALL ON FUNCTION public.yaj_my_hosting_usage() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.yaj_my_hosting_usage() TO authenticated;
-- Rollback-only free fixture, no real account or broadcast touched.
DO $$
DECLARE u uuid:=gen_random_uuid(); r jsonb; s uuid;
BEGIN
 BEGIN
 r:=public.broadcast_host_reserve(u,'pod_fixture'); IF NOT (r->>'allowed')::boolean THEN RAISE EXCEPTION 'reserve failed'; END IF;
 s:=(r->>'session_id')::uuid;
 IF (public.broadcast_host_reserve(u,'pod_fixture')->>'session_id')::uuid<>s THEN RAISE EXCEPTION 'reconnect reset'; END IF;
 IF public.broadcast_host_reserve(u,'pod_other')->>'reason'<>'another_broadcast_active' THEN RAISE EXCEPTION 'parallel host admitted'; END IF;
 IF NOT public.broadcast_host_finish(u,'pod_fixture',s) THEN RAISE EXCEPTION 'finish failed'; END IF;
 IF public.broadcast_host_finish(u,'pod_fixture',s) THEN RAISE EXCEPTION 'finish replay'; END IF;
 RAISE EXCEPTION 'rollback fixture' USING ERRCODE='YJ999';
 EXCEPTION WHEN SQLSTATE 'YJ999' THEN NULL;
 END;
END $$;
