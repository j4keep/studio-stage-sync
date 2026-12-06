-- Activate new-station capacity enforcement; never delete or disable existing stations.
-- The existing BEFORE INSERT/UPDATE trigger is the authoritative race-safe guard.
CREATE FUNCTION public.yaj_my_station_capacity() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 u uuid:=auth.uid();
 enabled boolean;
BEGIN
 IF u IS NULL THEN RAISE EXCEPTION 'sign_in_required' USING ERRCODE='28000'; END IF;
 SELECT enforced INTO enabled FROM public.membership_enforcement WHERE feature='radio_station_count';
 IF NOT FOUND THEN RAISE EXCEPTION 'station_capacity_unavailable'; END IF;
 RETURN public.radio_station_slot_decision(u,enabled);
END $$;
REVOKE ALL ON FUNCTION public.yaj_my_station_capacity() FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.yaj_my_station_capacity() TO authenticated;
DO $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid='public.radio_stations'::regclass AND tgname='radio_station_capacity_guard' AND tgenabled IN ('O','A') AND NOT tgisinternal) THEN
 RAISE EXCEPTION 'radio station capacity trigger missing';
 END IF;
 IF (SELECT count(*) FROM public.broadcast_limits WHERE (tier='free' AND max_stations=0) OR (tier='plus' AND max_stations=1) OR (tier='pro' AND max_stations=3))<>3 THEN
 RAISE EXCEPTION 'unexpected station limits';
 END IF;
 UPDATE public.membership_enforcement SET enforced=true,updated_at=now() WHERE feature='radio_station_count';
 IF NOT FOUND THEN RAISE EXCEPTION 'station enforcement setting missing'; END IF;
 IF has_function_privilege('anon','public.yaj_my_station_capacity()','EXECUTE') THEN RAISE EXCEPTION 'anonymous station capacity access'; END IF;
END $$;
