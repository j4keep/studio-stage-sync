-- Separate staged switch; no upload restriction becomes active on migration.
-- Direct Storage metadata writes use the same account advisory lock as R2 reservations.
ALTER TABLE public.membership_enforcement DROP CONSTRAINT membership_enforcement_feature_check;
ALTER TABLE public.membership_enforcement ADD CONSTRAINT membership_enforcement_feature_check CHECK(feature IN ('radio_station_count','storage_bytes'));
INSERT INTO public.membership_enforcement(feature,enforced) VALUES('storage_bytes',false);
CREATE FUNCTION public.yaj_guard_cloud_storage_capacity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid; n bigint; prior bigint:=0; used bigint; lim bigint; r2 bigint;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.membership_enforcement WHERE feature='storage_bytes' AND enforced) THEN RETURN NEW; END IF;
 IF NEW.bucket_id NOT IN ('media','private-resumes') THEN RETURN NEW; END IF;
 IF NEW.owner_id IS NULL OR NEW.owner_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
  RAISE EXCEPTION 'storage_owner_unverified';
 END IF;
 u:=NEW.owner_id::uuid;
 IF NEW.metadata->>'size' IS NULL OR NEW.metadata->>'size' !~ '^[0-9]{1,18}$' THEN RAISE EXCEPTION 'storage_size_unverified'; END IF;
 n:=(NEW.metadata->>'size')::bigint;
 IF TG_OP='UPDATE' THEN
  IF OLD.owner_id IS DISTINCT FROM NEW.owner_id THEN RAISE EXCEPTION 'storage_owner_change_forbidden'; END IF;
  IF OLD.metadata->>'size' ~ '^[0-9]{1,18}$' THEN prior:=(OLD.metadata->>'size')::bigint; END IF;
  -- Permit metadata-only updates and shrinking existing files even for downgraded accounts.
  IF n<=prior AND OLD.bucket_id=NEW.bucket_id THEN RETURN NEW; END IF;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('yaj-storage:'||u::text,0));
 SELECT max_bytes INTO STRICT lim FROM public.storage_allowance_limits WHERE tier=public.ai_quota_user_tier(u,clock_timestamp());
 used:=public.yaj_supabase_storage_bytes(u);
 SELECT COALESCE(sum(CASE WHEN status='confirmed' THEN actual_bytes ELSE reserved_bytes END),0) INTO r2
 FROM public.storage_usage_objects WHERE user_id=u AND (status='confirmed' OR expires_at>clock_timestamp());
 IF used-prior+r2+n>lim THEN RAISE EXCEPTION 'storage_allowance_exceeded'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.yaj_guard_cloud_storage_capacity() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER yaj_cloud_storage_capacity BEFORE INSERT OR UPDATE ON storage.objects FOR EACH ROW EXECUTE FUNCTION public.yaj_guard_cloud_storage_capacity();
-- Existing R2 reservations must never expire silently into uncounted stored bytes.
-- Keep pending holds charged until trusted reconciliation proves actual object size or absence.
DO $$
DECLARE f text; old text:='(o.status = ''confirmed'' OR o.expires_at > v_now)';
BEGIN
 SELECT pg_get_functiondef('public.reserve_storage_bytes(uuid,text,bigint,boolean)'::regprocedure) INTO f;
 IF strpos(f,old)=0 THEN RAISE EXCEPTION 'reservation function changed'; END IF;
 EXECUTE replace(f,old,'(o.status IN (''confirmed'',''reserved''))');
END $$;
-- Update account readout to include pending holds even after expiry.
DO $$
DECLARE f text; old text:='(status=''confirmed'' OR expires_at>t)';
BEGIN
 SELECT pg_get_functiondef('public.yaj_my_extended_usage()'::regprocedure) INTO f;
 IF strpos(f,old)=0 THEN RAISE EXCEPTION 'usage definition changed'; END IF;
 EXECUTE replace(f,old,'(status IN (''confirmed'',''reserved''))');
END $$;
-- Enforced R2 uploads must not overwrite existing or pending keys. This prevents
-- concurrent signed URLs for differing sizes from sharing one reservation.
DO $$
DECLARE f text; old text:='ELSIF p_enforce AND v_used + p_bytes > v_limit THEN';
BEGIN
 SELECT pg_get_functiondef('public.reserve_storage_bytes(uuid,text,bigint,boolean)'::regprocedure) INTO f;
 IF strpos(f,old)=0 THEN RAISE EXCEPTION 'reservation function changed'; END IF;
 EXECUTE replace(f,old,'ELSIF p_enforce AND v_owner IS NOT NULL THEN
    v_allowed := false; v_reason := ''object_key_already_reserved'';
  ELSIF p_enforce AND v_used + p_bytes > v_limit THEN');
END $$;
-- Cross-provider direct uploads must count all pending R2 holds too.
CREATE OR REPLACE FUNCTION public.yaj_guard_cloud_storage_capacity()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE u uuid; n bigint; prior bigint:=0; used bigint; lim bigint; r2 bigint;
BEGIN
 IF NOT EXISTS(SELECT 1 FROM public.membership_enforcement WHERE feature='storage_bytes' AND enforced) THEN RETURN NEW; END IF;
 IF NEW.bucket_id NOT IN ('media','private-resumes') THEN RETURN NEW; END IF;
 IF NEW.owner_id IS NULL OR NEW.owner_id !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RAISE EXCEPTION 'storage_owner_unverified'; END IF;
 u:=NEW.owner_id::uuid;
 IF NEW.metadata->>'size' IS NULL OR NEW.metadata->>'size' !~ '^[0-9]{1,18}$' THEN RAISE EXCEPTION 'storage_size_unverified'; END IF;
 n:=(NEW.metadata->>'size')::bigint;
 IF TG_OP='UPDATE' THEN
  IF OLD.owner_id IS DISTINCT FROM NEW.owner_id OR OLD.bucket_id IS DISTINCT FROM NEW.bucket_id THEN RAISE EXCEPTION 'storage_owner_change_forbidden'; END IF;
  IF OLD.metadata->>'size' ~ '^[0-9]{1,18}$' THEN prior:=(OLD.metadata->>'size')::bigint; END IF;
  IF n<=prior THEN RETURN NEW; END IF;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('yaj-storage:'||u::text,0));
 SELECT max_bytes INTO STRICT lim FROM public.storage_allowance_limits WHERE tier=public.ai_quota_user_tier(u,clock_timestamp());
 used:=public.yaj_supabase_storage_bytes(u);
 SELECT COALESCE(sum(CASE WHEN status='confirmed' THEN actual_bytes ELSE reserved_bytes END),0) INTO r2 FROM public.storage_usage_objects WHERE user_id=u;
 IF used-prior+r2+n>lim THEN RAISE EXCEPTION 'storage_allowance_exceeded'; END IF;
 RETURN NEW;
END $$;
-- The pending reservation retention is conservative and requires reconciliation.
-- Rollback-only fixture: elapsed holds still count, repeat keys cannot replace them.
DO $$
DECLARE u uuid:=gen_random_uuid(); k text:='selftest/'||gen_random_uuid()::text; r jsonb;
BEGIN
 BEGIN
 r:=public.reserve_storage_bytes(u,k,500000000,true);
 IF r->>'allowed'<>'true' THEN RAISE EXCEPTION 'initial reservation refused'; END IF;
 UPDATE public.storage_usage_objects SET expires_at=now()-interval '1 hour' WHERE object_key=k;
 r:=public.reserve_storage_bytes(u,k||'x',1,true);
 IF r->>'allowed'<>'false' THEN RAISE EXCEPTION 'expired hold escaped quota'; END IF;
 r:=public.reserve_storage_bytes(u,k,1,true);
 IF r->>'reason'<>'object_key_already_reserved' THEN RAISE EXCEPTION 'duplicate key admitted'; END IF;
 RAISE EXCEPTION 'rollback fixture' USING ERRCODE='YJ999';
 EXCEPTION WHEN SQLSTATE 'YJ999' THEN NULL;
 END;
END $$;
