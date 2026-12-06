-- Atomic admission: room ownership and budget are checked before stage becomes live.
-- A budgeted room name is single-use after closure, preventing old tokens being reused
-- against a later broadcast. Existing (unbudgeted) rooms are unaffected until rollout.
CREATE FUNCTION public.yaj_budgeted_stage_open(p_host uuid,p_room text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE b jsonb; s jsonb; owner_id uuid; station_id uuid;
BEGIN
 IF p_host IS NULL OR p_room IS NULL OR p_room !~ '^[a-zA-Z0-9_-]{1,128}$' THEN RAISE EXCEPTION 'invalid_host_request'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('broadcast-host:'||p_host::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('yaj-live-stage:'||p_room,0));
 IF p_room ~ '^radio-[0-9a-f-]{36}-[0-9a-f-]{36}$' THEN
   station_id:=substring(p_room from 7 for 36)::uuid;
   SELECT owner_user_id INTO owner_id FROM public.radio_stations WHERE id=station_id;
 ELSIF p_room ~ '^(circle_|cexcl_|cexclinv_|user_)' THEN
   SELECT host_user_id INTO owner_id FROM public.circle_live_sessions WHERE room=p_room AND status='live' ORDER BY started_at DESC LIMIT 1;
 ELSIF p_room ~ '^pod_[a-zA-Z0-9_-]+$' THEN
   SELECT host_user_id INTO owner_id FROM public.live_stage_sessions WHERE room=p_room;
   owner_id:=COALESCE(owner_id,p_host);
 ELSE RETURN jsonb_build_object('ok',false,'reason','unsupported_broadcast_room');
 END IF;
 IF owner_id IS DISTINCT FROM p_host THEN RETURN jsonb_build_object('ok',false,'reason','not_host'); END IF;
 IF EXISTS(SELECT 1 FROM public.broadcast_host_sessions WHERE room=p_room AND ended_at IS NOT NULL) THEN
   RETURN jsonb_build_object('ok',false,'reason','room_already_closed');
 END IF;
 IF EXISTS(SELECT 1 FROM public.live_stage_sessions WHERE room=p_room AND status='ended') THEN
   RETURN jsonb_build_object('ok',false,'reason','room_already_closed');
 END IF;
 b:=public.broadcast_host_reserve(p_host,p_room);
 IF b->>'allowed' IS DISTINCT FROM 'true' THEN RETURN jsonb_build_object('ok',false,'reason',b->>'reason'); END IF;
 s:=public.live_stage_open(p_host,p_room);
 IF s->>'ok' IS DISTINCT FROM 'true' THEN RAISE EXCEPTION 'stage_open_failed'; END IF;
 RETURN s||b;
END $$;
REVOKE ALL ON FUNCTION public.yaj_budgeted_stage_open(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.yaj_budgeted_stage_open(uuid,text) TO service_role;

-- Separate closing from finished: refuse joins before contacting LiveKit.
ALTER TABLE public.broadcast_host_sessions ADD COLUMN closing_at timestamptz;
CREATE FUNCTION public.yaj_begin_broadcast_close(p_host uuid,p_room text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path='' AS $$
DECLARE s public.broadcast_host_sessions%ROWTYPE;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('broadcast-host:'||p_host::text,0));
 PERFORM pg_advisory_xact_lock(hashtextextended('yaj-live-stage:'||p_room,0));
 SELECT * INTO s FROM public.broadcast_host_sessions WHERE host_id=p_host AND room=p_room AND ended_at IS NULL FOR UPDATE;
 IF NOT FOUND THEN RETURN jsonb_build_object('ok',false,'reason','no_live_session'); END IF;
 UPDATE public.broadcast_host_sessions SET closing_at=COALESCE(closing_at,clock_timestamp()) WHERE id=s.id;
 PERFORM public.live_stage_end(p_host,p_room);
 UPDATE public.circle_live_sessions SET status='ended',ended_at=clock_timestamp() WHERE host_user_id=p_host AND room=p_room AND status='live';
 UPDATE public.radio_stations SET is_live=false,live_session_id=NULL,live_title=NULL,live_started_at=NULL
 WHERE owner_user_id=p_host AND ('radio-'||id::text||'-'||live_session_id=p_room OR live_session_id=p_room);
 RETURN jsonb_build_object('ok',true,'session_id',s.id);
END $$;
REVOKE ALL ON FUNCTION public.yaj_begin_broadcast_close(uuid,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.yaj_begin_broadcast_close(uuid,text) TO service_role;
-- Rollback fixture: rejected ownership cannot create a stage; closed names cannot reopen.
DO $$
DECLARE u uuid:=gen_random_uuid(); r jsonb; room_name text:='pod_test_'||replace(gen_random_uuid()::text,'-',''); sid uuid;
BEGIN
 BEGIN
 r:=public.yaj_budgeted_stage_open(u,'user_nonexistent');
 IF r->>'ok'<>'false' THEN RAISE EXCEPTION 'unowned circle admitted'; END IF;
 r:=public.yaj_budgeted_stage_open(u,room_name);
 IF r->>'ok'<>'true' THEN RAISE EXCEPTION 'open refused'; END IF;
 sid:=(r->>'session_id')::uuid;
 IF public.yaj_budgeted_stage_open(u,room_name)->>'session_id'<>sid::text THEN RAISE EXCEPTION 'reconnect changed budget'; END IF;
 IF public.yaj_begin_broadcast_close(u,room_name)->>'ok'<>'true' THEN RAISE EXCEPTION 'close refused'; END IF;
 IF public.yaj_budgeted_stage_open(u,room_name)->>'reason'<>'room_already_closed' THEN RAISE EXCEPTION 'closing room reopened'; END IF;
 IF NOT public.broadcast_host_finish(u,room_name,sid) THEN RAISE EXCEPTION 'finish refused'; END IF;
 IF public.yaj_budgeted_stage_open(u,room_name)->>'reason'<>'room_already_closed' THEN RAISE EXCEPTION 'closed room reopened'; END IF;
 RAISE EXCEPTION 'rollback fixture' USING ERRCODE='YJ999';
 EXCEPTION WHEN SQLSTATE 'YJ999' THEN NULL;
 END;
END $$;
