-- Count existing Supabase files directly from authoritative storage metadata.
-- R2 inventory is not yet reconciled. Do not enable global enforcement here.
CREATE FUNCTION public.yaj_supabase_storage_bytes(p_user uuid)
RETURNS bigint LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT COALESCE(sum(CASE WHEN o.metadata->>'size' ~ '^[0-9]{1,18}$'
 THEN (o.metadata->>'size')::bigint ELSE 0 END),0)::bigint
 FROM storage.objects o WHERE o.owner_id=p_user::text
$$;
REVOKE ALL ON FUNCTION public.yaj_supabase_storage_bytes(uuid) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.yaj_supabase_storage_bytes(uuid) TO service_role;
-- Include Supabase objects in R2 quota decisions without copying them to a second ledger.
-- Actual Supabase writes still require separate admission controls before rollout.
DO $$
DECLARE definition text; old_clause text := 'SELECT o.user_id INTO v_owner FROM public.storage_usage_objects o WHERE o.object_key = p_key;';
BEGIN
 SELECT pg_get_functiondef('public.reserve_storage_bytes(uuid,text,bigint,boolean)'::regprocedure) INTO definition;
 IF strpos(definition,old_clause)=0 THEN RAISE EXCEPTION 'storage reservation definition changed'; END IF;
 EXECUTE replace(definition,old_clause,
 'v_used := v_used + public.yaj_supabase_storage_bytes(p_user_id); ' || old_clause);
END $$;
-- Own-account usage only, with explicit coverage limitations.
CREATE FUNCTION public.yaj_my_extended_usage() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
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
 SELECT COALESCE(sum(CASE WHEN status='confirmed' THEN actual_bytes ELSE reserved_bytes END),0) INTO r2_used
 FROM public.storage_usage_objects WHERE user_id=u AND (status='confirmed' OR expires_at>t);
 SELECT count(*) INTO station_used FROM public.radio_stations WHERE owner_user_id=u;
 SELECT max_stations INTO STRICT station_limit FROM public.broadcast_limits WHERE tier=tier_name;
 SELECT enforced INTO station_enforced FROM public.membership_enforcement WHERE feature='radio_station_count';
 RETURN jsonb_build_object('tier',tier_name,'as_of',t,
 'voice',jsonb_build_object('used_seconds',voice_used,'limit_seconds',voice_limit,'resets_at',month_end),
 'storage',jsonb_build_object('recorded_bytes',sb_used+r2_used,'supabase_bytes',sb_used,'r2_recorded_bytes',r2_used,'limit_bytes',storage_limit,'inventory_complete',false),
 'stations',jsonb_build_object('used',station_used,'limit',station_limit,'enforced',COALESCE(station_enforced,false)));
END $$;
REVOKE ALL ON FUNCTION public.yaj_my_extended_usage() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.yaj_my_extended_usage() TO authenticated;
DO $$
BEGIN
 IF has_function_privilege('anon','public.yaj_my_extended_usage()','EXECUTE') OR has_function_privilege('authenticated','public.yaj_supabase_storage_bytes(uuid)','EXECUTE') THEN RAISE EXCEPTION 'usage privacy regression'; END IF;
END $$;
