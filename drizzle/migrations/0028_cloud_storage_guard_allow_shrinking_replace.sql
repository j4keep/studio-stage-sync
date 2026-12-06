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
  -- a replacing upload arrives as an insert that then becomes an update of the member's existing file
  SELECT COALESCE(sum((x.metadata->>'size')::bigint),0),count(*)>0 INTO prior,sized FROM storage.objects x
  WHERE x.bucket_id=NEW.bucket_id AND x.name=NEW.name AND x.owner_id=NEW.owner_id AND x.metadata->>'size' ~ '^[0-9]{1,18}$';
  IF sized AND n<=prior THEN RETURN NEW; END IF;
  sized:=sized OR NEW.metadata->>'size' ~ '^[0-9]{1,18}$';
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('yaj-storage:'||u::text,0));
 SELECT max_bytes INTO STRICT lim FROM public.storage_allowance_limits WHERE tier=public.ai_quota_user_tier(u,clock_timestamp());
 used:=public.yaj_supabase_storage_bytes(u);
 r2:=public.yaj_r2_charged_bytes(u,NULL);
 IF used-prior+r2+n>lim OR (NOT sized AND used+r2>=lim) THEN
  RAISE EXCEPTION 'storage_allowance_exceeded' USING ERRCODE='P0001',HINT='This account has used all of its storage space.';
 END IF;
 RETURN NEW;
END $$;