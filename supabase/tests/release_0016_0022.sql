-- Release self-test for migrations 0016-0022 (masked interviews, private résumés, deleted-account cleanup,
-- server social counter, station capacity, storage/voice usage, broadcast hosting budget) and the
-- Free / Plus / Pro allowance boundaries. Everything runs in one transaction that always ends in an
-- exception, so no row is saved, no membership is granted and no notification is sent. Expected final
-- message: "RELEASE2_TEST passed=<n> failed=0 skipped=<n>". Run with a privileged connection (the backend
-- SQL tool); the sandbox role cannot call these functions.
DO $$
DECLARE
  n uuid; other uuid; adm uuid; jn uuid; a1 uuid; a2 uuid; s uuid; s2 uuid; fx uuid := gen_random_uuid();
  r jsonb; v jsonb; okt text[] := '{}'; badt text[] := '{}'; skipped int := 0; st text; summary text;
  t timestamptz := statement_timestamp(); ds timestamptz; ms timestamptz; me timestamptz; de timestamptz;
  i int; cnt int; u0 bigint; lim bigint; rem bigint; b0 bigint; path text; c record; ok boolean; mn timestamptz;
BEGIN
  ds := date_trunc('day', t AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'; de := ds + interval '1 day';
  ms := date_trunc('month', t AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  me := (date_trunc('month', t AT TIME ZONE 'UTC') + interval '1 month') AT TIME ZONE 'UTC';
  SELECT ur.user_id INTO adm FROM public.user_roles ur WHERE ur.role = 'admin' LIMIT 1;
  SELECT u.id INTO n FROM auth.users u WHERE NOT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = u.id) ORDER BY u.created_at LIMIT 1;
  SELECT u.id INTO other FROM auth.users u WHERE u.id <> n AND NOT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = u.id) ORDER BY u.created_at DESC LIMIT 1;
  IF n IS NULL OR other IS NULL OR adm IS NULL THEN RAISE EXCEPTION 'RELEASE2_TEST no fixture accounts'; END IF;
  IF EXISTS (SELECT 1 FROM public.user_subscriptions) THEN RAISE EXCEPTION 'RELEASE2_TEST refuses to run: memberships exist'; END IF;
  IF EXISTS (SELECT 1 FROM public.broadcast_host_sessions WHERE ended_at IS NULL) THEN RAISE EXCEPTION 'RELEASE2_TEST refuses to run: a broadcast is open'; END IF;
  PERFORM set_config('request.jwt.claims', '{}', true);
  -- The station limit is switched off in production (owner's decision); it is turned on only inside this transaction.
  UPDATE public.membership_enforcement SET enforced = true WHERE feature = 'radio_station_count';

  -- ===== 0016 masked interview visibility =====
  INSERT INTO public.job_listings (employer_id, title, description, category, employment_type, status)
    VALUES (n, 'fx job', 'fixture', 'other', 'full_time', 'open') RETURNING id INTO jn;
  INSERT INTO public.job_applications (job_id, applicant_id, status, anonymous_mode, full_name, email, phone, resume_url, references_json)
    VALUES (jn, other, 'interview', true, 'FX Secret', 'fx@secret.test', '555', 'private-resume:x', jsonb_build_object('keep', 'me', 'yaj_interview',
      jsonb_build_object('at', t + interval '1 day', 'join_deadline', t + interval '2 days', 'call_kind', 'audio', 'room', 'spoofed', 'invited_at', t, 'external_url', 'https://leak.test', 'note', 'private')))
    RETURNING id INTO a1;
  SELECT public.yaj_mask_application(a) INTO v FROM public.job_applications a WHERE a.id = a1;
  IF (v->>'full_name' = 'Anonymous applicant' AND v->'email' = 'null' AND v->'phone' = 'null' AND v->'resume_url' = 'null') IS TRUE THEN okt := okt || 'interview/all:masked-identity'::text; ELSE badt := badt || ('interview/all:masked-identity=' || COALESCE((v - 'references_json')::text, 'null')); END IF;
  IF ((SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(v->'references_json') k) = ARRAY['yaj_interview'] AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(v#>'{references_json,yaj_interview}') k) = ARRAY['at','call_kind','invited_at','join_deadline','room'] AND v#>>'{references_json,yaj_interview,room}' = 'job-interview-' || a1::text AND v#>>'{references_json,yaj_interview,call_kind}' = 'audio') IS TRUE THEN okt := okt || 'interview/all:masked-schedule-only'::text; ELSE badt := badt || ('interview/all:masked-schedule-only=' || COALESCE((v->'references_json')::text, 'null')); END IF;
  UPDATE public.job_applications SET status = 'reviewing' WHERE id = a1;
  SELECT public.yaj_mask_application(a) INTO v FROM public.job_applications a WHERE a.id = a1;
  IF (v->'references_json' = 'null') IS TRUE THEN okt := okt || 'interview/all:no-schedule-outside-interview'::text; ELSE badt := badt || ('interview/all:no-schedule-outside-interview=' || COALESCE((v->'references_json')::text, 'null')); END IF;
  UPDATE public.job_applications SET anonymous_mode = false WHERE id = a1;
  IF ((SELECT public.yaj_mask_application(a) = to_jsonb(a) FROM public.job_applications a WHERE a.id = a1)) IS TRUE THEN okt := okt || 'interview/all:named-applicant-unmasked'::text; ELSE badt := badt || ('interview/all:named-applicant-unmasked=' || COALESCE(('')::text, 'null')); END IF;

  -- ===== 0017 private résumés =====
  path := adm::text || '/' || fx::text || '.pdf';
  INSERT INTO public.job_applications (job_id, applicant_id, status, anonymous_mode, resume_url)
    VALUES (jn, adm, 'applied', false, 'private-resume:' || path) RETURNING id INTO a2;
  IF ((SELECT NOT public AND file_size_limit = 10485760 FROM storage.buckets WHERE id = 'private-resumes')) IS TRUE THEN okt := okt || 'resume/all:bucket-private'::text; ELSE badt := badt || ('resume/all:bucket-private=' || COALESCE(('')::text, 'null')); END IF;
  IF (NOT public.yaj_can_read_resume(path)) IS TRUE THEN okt := okt || 'resume/all:no-jwt-denied'::text; ELSE badt := badt || ('resume/all:no-jwt-denied=' || COALESCE(('')::text, 'null')); END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', n, 'role', 'authenticated')::text, true);
  IF (public.yaj_can_read_resume(path)) IS TRUE THEN okt := okt || 'resume/all:employer-can-read'::text; ELSE badt := badt || ('resume/all:employer-can-read=' || COALESCE(('')::text, 'null')); END IF;
  IF (NOT public.yaj_can_read_resume(adm::text || '/' || gen_random_uuid()::text || '.pdf')) IS TRUE THEN okt := okt || 'resume/all:wrong-file-denied'::text; ELSE badt := badt || ('resume/all:wrong-file-denied=' || COALESCE(('')::text, 'null')); END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true);
  IF (NOT public.yaj_can_read_resume(path)) IS TRUE THEN okt := okt || 'resume/all:other-member-denied'::text; ELSE badt := badt || ('resume/all:other-member-denied=' || COALESCE(('')::text, 'null')); END IF;
  PERFORM set_config('request.jwt.claims', '{}', true);
  UPDATE public.job_applications SET anonymous_mode = true WHERE id = a2;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', n, 'role', 'authenticated')::text, true);
  IF (NOT public.yaj_can_read_resume(path)) IS TRUE THEN okt := okt || 'resume/all:anonymous-applicant-denied'::text; ELSE badt := badt || ('resume/all:anonymous-applicant-denied=' || COALESCE(('')::text, 'null')); END IF;
  PERFORM set_config('request.jwt.claims', '{}', true);
  UPDATE public.job_applications SET anonymous_mode = false, status = 'withdrawn' WHERE id = a2;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', n, 'role', 'authenticated')::text, true);
  IF (NOT public.yaj_can_read_resume(path)) IS TRUE THEN okt := okt || 'resume/all:withdrawn-denied'::text; ELSE badt := badt || ('resume/all:withdrawn-denied=' || COALESCE(('')::text, 'null')); END IF;
  PERFORM set_config('request.jwt.claims', '{}', true);
  UPDATE public.job_applications SET anonymous_mode = false, status = 'rejected' WHERE id = a2;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', n, 'role', 'authenticated')::text, true);
  IF (NOT public.yaj_can_read_resume(path)) IS TRUE THEN okt := okt || 'resume/all:rejected-denied'::text; ELSE badt := badt || ('resume/all:rejected-denied=' || COALESCE(('')::text, 'null')); END IF;
  PERFORM set_config('request.jwt.claims', '{}', true);
  UPDATE public.job_applications SET status = 'applied', resume_url = 'private-resume:' || other::text || '/' || fx::text || '.pdf' WHERE id = a2;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', n, 'role', 'authenticated')::text, true);
  IF (NOT public.yaj_can_read_resume(other::text || '/' || fx::text || '.pdf')) IS TRUE THEN okt := okt || 'resume/all:path-owner-mismatch-denied'::text; ELSE badt := badt || ('resume/all:path-owner-mismatch-denied=' || COALESCE(('')::text, 'null')); END IF;
  PERFORM set_config('request.jwt.claims', '{}', true);
  UPDATE public.job_applications SET resume_url = 'private-resume:' || path WHERE id = a2;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  st := NULL; BEGIN INSERT INTO storage.objects (bucket_id, name, owner_id) VALUES ('private-resumes', path, adm::text); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  EXECUTE 'RESET ROLE';
  IF (st IS NULL) IS TRUE THEN okt := okt || 'resume/all:owner-upload-allowed'::text; ELSE badt := badt || ('resume/all:owner-upload-allowed=' || COALESCE((st)::text, 'null')); END IF;
  EXECUTE 'SET LOCAL ROLE authenticated';
  st := NULL; BEGIN INSERT INTO storage.objects (bucket_id, name, owner_id) VALUES ('private-resumes', other::text || '/' || gen_random_uuid()::text || '.pdf', adm::text); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  EXECUTE 'RESET ROLE';
  IF (st = '42501') IS TRUE THEN okt := okt || 'resume/all:other-folder-refused'::text; ELSE badt := badt || ('resume/all:other-folder-refused=' || COALESCE((st)::text, 'null')); END IF;
  EXECUTE 'SET LOCAL ROLE authenticated';
  st := NULL; BEGIN INSERT INTO storage.objects (bucket_id, name, owner_id) VALUES ('private-resumes', adm::text || '/' || gen_random_uuid()::text || '.exe', adm::text); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  EXECUTE 'RESET ROLE';
  IF (st = '42501') IS TRUE THEN okt := okt || 'resume/all:bad-type-refused'::text; ELSE badt := badt || ('resume/all:bad-type-refused=' || COALESCE((st)::text, 'null')); END IF;
  EXECUTE 'SET LOCAL ROLE authenticated';
  st := NULL; BEGIN INSERT INTO storage.objects (bucket_id, name, owner_id) VALUES ('private-resumes', adm::text || '/x/' || gen_random_uuid()::text || '.pdf', adm::text); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  EXECUTE 'RESET ROLE';
  IF (st = '42501') IS TRUE THEN okt := okt || 'resume/all:nested-path-refused'::text; ELSE badt := badt || ('resume/all:nested-path-refused=' || COALESCE((st)::text, 'null')); END IF;
  EXECUTE 'SET LOCAL ROLE authenticated';
  st := NULL; BEGIN INSERT INTO storage.objects (bucket_id, name, owner_id) VALUES ('media', 'resumes/' || adm::text || '/fx.pdf', adm::text); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  EXECUTE 'RESET ROLE';
  IF (st = '42501') IS TRUE THEN okt := okt || 'resume/all:legacy-public-resume-upload-refused'::text; ELSE badt := badt || ('resume/all:legacy-public-resume-upload-refused=' || COALESCE((st)::text, 'null')); END IF;
  EXECUTE 'SET LOCAL ROLE authenticated';
  st := NULL; BEGIN INSERT INTO storage.objects (bucket_id, name, owner_id) VALUES ('media', 'Resumes/' || adm::text || '/fx.pdf', adm::text); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  EXECUTE 'RESET ROLE';
  IF (st = '42501') IS TRUE THEN okt := okt || 'resume/all:legacy-public-resume-upload-case-refused'::text; ELSE badt := badt || ('resume/all:legacy-public-resume-upload-case-refused=' || COALESCE((st)::text, 'null')); END IF;
  EXECUTE 'SET LOCAL ROLE authenticated';
  st := NULL; BEGIN INSERT INTO storage.objects (bucket_id, name, owner_id) VALUES ('media', 'posts/' || adm::text || '/fx-' || fx::text || '.png', adm::text); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  EXECUTE 'RESET ROLE';
  IF (st IS NULL) IS TRUE THEN okt := okt || 'core/free:ordinary-media-upload-still-allowed'::text; ELSE badt := badt || ('core/free:ordinary-media-upload-still-allowed=' || COALESCE((st)::text, 'null')); END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT count(*) INTO cnt FROM storage.objects WHERE bucket_id = 'private-resumes' AND name = path;
  EXECUTE 'RESET ROLE';
  IF (cnt = 1) IS TRUE THEN okt := okt || 'resume/all:owner-sees-file'::text; ELSE badt := badt || ('resume/all:owner-sees-file=' || COALESCE((cnt)::text, 'null')); END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', n, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT count(*) INTO cnt FROM storage.objects WHERE bucket_id = 'private-resumes' AND name = path;
  EXECUTE 'RESET ROLE';
  IF (cnt = 1) IS TRUE THEN okt := okt || 'resume/all:employer-sees-file'::text; ELSE badt := badt || ('resume/all:employer-sees-file=' || COALESCE((cnt)::text, 'null')); END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT count(*) INTO cnt FROM storage.objects WHERE bucket_id = 'private-resumes' AND name = path;
  EXECUTE 'RESET ROLE';
  IF (cnt = 0) IS TRUE THEN okt := okt || 'resume/all:other-member-sees-nothing'::text; ELSE badt := badt || ('resume/all:other-member-sees-nothing=' || COALESCE((cnt)::text, 'null')); END IF;
  EXECUTE 'SET LOCAL ROLE anon';
  SELECT count(*) INTO cnt FROM storage.objects WHERE bucket_id = 'private-resumes';
  EXECUTE 'RESET ROLE';
  IF (cnt = 0) IS TRUE THEN okt := okt || 'resume/all:signed-out-sees-nothing'::text; ELSE badt := badt || ('resume/all:signed-out-sees-nothing=' || COALESCE((cnt)::text, 'null')); END IF;
  PERFORM set_config('request.jwt.claims', '{}', true);

  -- ===== 0018 deleted-account cleanup =====
  IF (NOT EXISTS (SELECT 1 FROM public.follows f WHERE NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = f.follower_id) OR NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = f.following_id))) IS TRUE THEN okt := okt || 'cleanup/all:no-orphan-follows'::text; ELSE badt := badt || ('cleanup/all:no-orphan-follows=' || COALESCE(('')::text, 'null')); END IF;
  IF (NOT EXISTS (SELECT 1 FROM public.conversation_participants p WHERE NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p.user_id))) IS TRUE THEN okt := okt || 'cleanup/all:no-orphan-participants'::text; ELSE badt := badt || ('cleanup/all:no-orphan-participants=' || COALESCE(('')::text, 'null')); END IF;
  IF (NOT EXISTS (SELECT 1 FROM public.profiles p WHERE NOT EXISTS (SELECT 1 FROM auth.users u WHERE u.id = p.user_id))) IS TRUE THEN okt := okt || 'cleanup/all:no-orphan-profiles'::text; ELSE badt := badt || ('cleanup/all:no-orphan-profiles=' || COALESCE(('')::text, 'null')); END IF;
  IF (NOT EXISTS (SELECT 1 FROM auth.users u WHERE NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.user_id = u.id))) IS TRUE THEN okt := okt || 'cleanup/all:every-account-kept-its-profile'::text; ELSE badt := badt || ('cleanup/all:every-account-kept-its-profile=' || COALESCE(('')::text, 'null')); END IF;
  IF ((SELECT count(*) FROM pg_constraint WHERE conname IN ('follows_follower_auth_cleanup_fk','follows_following_auth_cleanup_fk','conversation_participants_auth_cleanup_fk','profiles_auth_cleanup_fk') AND contype = 'f' AND convalidated AND confdeltype = 'c' AND confrelid = 'auth.users'::regclass) = 4) IS TRUE THEN okt := okt || 'cleanup/all:four-validated-cascading-keys'::text; ELSE badt := badt || ('cleanup/all:four-validated-cascading-keys=' || COALESCE(('')::text, 'null')); END IF;
  st := NULL; BEGIN INSERT INTO public.follows (follower_id, following_id) VALUES (gen_random_uuid(), n); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  IF (st = '23503') IS TRUE THEN okt := okt || 'cleanup/all:stale-follow-cannot-return'::text; ELSE badt := badt || ('cleanup/all:stale-follow-cannot-return=' || COALESCE((st)::text, 'null')); END IF;
  IF (NOT EXISTS (SELECT 1 FROM pg_constraint WHERE contype = 'f' AND confdeltype = 'c' AND confrelid = 'auth.users'::regclass AND conrelid IN ('public.messages'::regclass, 'public.job_applications'::regclass, 'public.purchases'::regclass, 'public.fundraiser_donations'::regclass))) IS TRUE THEN okt := okt || 'cleanup/all:history-tables-not-tied-to-account-removal'::text; ELSE badt := badt || ('cleanup/all:history-tables-not-tied-to-account-removal=' || COALESCE(('')::text, 'null')); END IF;

  -- ===== 0019 server social counter =====
  INSERT INTO public.account_safety_policies (user_id) VALUES (other) ON CONFLICT (user_id) DO NOTHING;
  INSERT INTO public.account_safety_policies (user_id) VALUES (n) ON CONFLICT (user_id) DO NOTHING;
  -- the age band always follows the birth date, so the fixtures get a 15-year-old and a 30-year-old birth date
  PERFORM set_config('yaj.legacy_dob_correction', 'on', true);
  UPDATE public.account_safety_policies SET date_of_birth = ((t AT TIME ZONE 'UTC')::date - interval '15 years')::date, daily_social_limit_minutes = 2, parent_account_id = NULL, social_minutes_used_today = 7, social_usage_date = (t AT TIME ZONE 'UTC')::date - 1 WHERE user_id = other;
  UPDATE public.account_safety_policies SET date_of_birth = ((t AT TIME ZONE 'UTC')::date - interval '30 years')::date, daily_social_limit_minutes = NULL, parent_account_id = NULL WHERE user_id = n;
  PERFORM set_config('yaj.legacy_dob_correction', 'off', true);
  IF (SELECT age_band FROM public.account_safety_policies WHERE user_id = other) IS DISTINCT FROM 'teen' THEN RAISE EXCEPTION 'RELEASE2_TEST teen fixture not a teen'; END IF;
  DELETE FROM public.social_usage_minutes WHERE user_id IN (n, other);
  DELETE FROM public.social_usage_baseline WHERE user_id IN (n, other);
  st := NULL; BEGIN PERFORM public.yaj_social_usage(true); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  IF (st = '28000') IS TRUE THEN okt := okt || 'teen/all:signed-out-refused'::text; ELSE badt := badt || ('teen/all:signed-out-refused=' || COALESCE((st)::text, 'null')); END IF;
  IF (NOT has_function_privilege('anon', 'public.yaj_social_usage(boolean)', 'execute') AND has_function_privilege('authenticated', 'public.yaj_social_usage(boolean)', 'execute') AND NOT has_table_privilege('authenticated', 'public.social_usage_minutes', 'select,insert,update,delete') AND NOT has_table_privilege('authenticated', 'public.social_usage_baseline', 'select,insert,update,delete')) IS TRUE THEN okt := okt || 'teen/all:privileges'::text; ELSE badt := badt || ('teen/all:privileges=' || COALESCE(('')::text, 'null')); END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true);
  r := public.yaj_social_usage(false);
  IF ((r->>'used')::int = 0 AND (r->>'limit')::int = 2 AND (r->>'allowed')::boolean AND (r->>'resets_at')::timestamptz = de AND (r->>'usage_date')::date = (t AT TIME ZONE 'UTC')::date) IS TRUE THEN okt := okt || 'teen/all:read-does-not-count'::text; ELSE badt := badt || ('teen/all:read-does-not-count=' || COALESCE((r)::text, 'null')); END IF;
  r := public.yaj_social_usage(true);
  IF ((r->>'used')::int = 1 AND (r->>'allowed')::boolean) IS TRUE THEN okt := okt || 'teen/all:first-minute-counted'::text; ELSE badt := badt || ('teen/all:first-minute-counted=' || COALESCE((r)::text, 'null')); END IF;
  r := public.yaj_social_usage(true); v := public.yaj_social_usage(true);
  IF ((v->>'used')::int IN (1, 2) AND (SELECT count(*) FROM public.social_usage_minutes WHERE user_id = other) = (v->>'used')::int) IS TRUE THEN okt := okt || 'teen/all:same-minute-from-second-device-counted-once'::text; ELSE badt := badt || ('teen/all:same-minute-from-second-device-counted-once=' || COALESCE((v)::text, 'null')); END IF;
  DELETE FROM public.social_usage_minutes WHERE user_id = other;
  mn := date_trunc('minute', clock_timestamp());
  INSERT INTO public.social_usage_minutes VALUES (other, ds - interval '1 minute'), (other, ds - interval '2 minutes'), (other, ds - interval '3 minutes');
  r := public.yaj_social_usage(false);
  IF ((r->>'used')::int = 0) IS TRUE THEN okt := okt || 'teen/all:yesterday-utc-not-counted'::text; ELSE badt := badt || ('teen/all:yesterday-utc-not-counted=' || COALESCE((r)::text, 'null')); END IF;
  INSERT INTO public.social_usage_minutes SELECT other, m FROM (SELECT ds + (g || ' minutes')::interval AS m FROM generate_series(0, 5) g) q WHERE m <> mn AND m < de ORDER BY m LIMIT 2;
  r := public.yaj_social_usage(true);
  IF ((r->>'used')::int = 2 AND NOT (r->>'allowed')::boolean AND (SELECT count(*) FROM public.social_usage_minutes WHERE user_id = other AND minute_start >= ds) = 2) IS TRUE THEN okt := okt || 'teen/all:limit-reached-blocks-and-stops-counting'::text; ELSE badt := badt || ('teen/all:limit-reached-blocks-and-stops-counting=' || COALESCE((r)::text, 'null')); END IF;
  UPDATE public.account_safety_policies SET daily_social_limit_minutes = 999, social_minutes_used_today = 0, social_usage_date = NULL WHERE user_id = other;
  IF ((SELECT daily_social_limit_minutes = 2 AND social_minutes_used_today = 7 AND social_usage_date = (t AT TIME ZONE 'UTC')::date - 1 FROM public.account_safety_policies WHERE user_id = other)) IS TRUE THEN okt := okt || 'teen/all:teen-cannot-raise-own-limit-or-reset-counter'::text; ELSE badt := badt || ('teen/all:teen-cannot-raise-own-limit-or-reset-counter=' || COALESCE(((SELECT to_jsonb(p) FROM public.account_safety_policies p WHERE user_id = other))::text, 'null')); END IF;
  r := public.yaj_social_usage(true);
  IF (NOT (r->>'allowed')::boolean AND (r->>'limit')::int = 2) IS TRUE THEN okt := okt || 'teen/all:still-blocked-after-self-edit'::text; ELSE badt := badt || ('teen/all:still-blocked-after-self-edit=' || COALESCE((r)::text, 'null')); END IF;
  PERFORM set_config('request.jwt.claims', '{}', true);
  UPDATE public.account_safety_policies SET parent_account_id = n WHERE user_id = other;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', n, 'role', 'authenticated')::text, true);
  UPDATE public.account_safety_policies SET daily_social_limit_minutes = 5 WHERE user_id = other;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true);
  r := public.yaj_social_usage(true);
  IF ((r->>'limit')::int = 5 AND (r->>'used')::int IN (2, 3)) IS TRUE THEN okt := okt || 'teen/all:parent-extension-applies'::text; ELSE badt := badt || ('teen/all:parent-extension-applies=' || COALESCE((r)::text, 'null')); END IF;
  PERFORM set_config('request.jwt.claims', '{}', true);
  UPDATE public.account_safety_policies SET parent_account_id = NULL, daily_social_limit_minutes = NULL WHERE user_id = other;
  INSERT INTO public.social_usage_baseline VALUES (other, (t AT TIME ZONE 'UTC')::date, 4);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true);
  r := public.yaj_social_usage(false);
  IF ((r->>'limit')::int = 120 AND (r->>'used')::int >= 6) IS TRUE THEN okt := okt || 'teen/all:missing-limit-defaults-to-120-and-earlier-minutes-kept'::text; ELSE badt := badt || ('teen/all:missing-limit-defaults-to-120-and-earlier-minutes-kept=' || COALESCE((r)::text, 'null')); END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', n, 'role', 'authenticated')::text, true);
  r := public.yaj_social_usage(true);
  IF (r->'limit' = 'null' AND (r->>'allowed')::boolean AND (r->>'used')::int = 1) IS TRUE THEN okt := okt || 'core/free:adult-has-no-social-limit'::text; ELSE badt := badt || ('core/free:adult-has-no-social-limit=' || COALESCE((r)::text, 'null')); END IF;
  PERFORM set_config('request.jwt.claims', '{}', true);

  -- ===== plan lookup: only an active, paid, in-date Plus or Pro counts =====
  IF (public.ai_quota_user_tier(other, clock_timestamp()) = 'free') IS TRUE THEN okt := okt || 'plan/free:no-membership-is-free'::text; ELSE badt := badt || ('plan/free:no-membership-is-free=' || COALESCE(('')::text, 'null')); END IF;
  DELETE FROM public.user_subscriptions WHERE user_id = other;
  INSERT INTO public.user_subscriptions (user_id, plan_type, status, payment_status, start_date, end_date) VALUES (other, 'pro', 'active', 'paid', t - interval '30 days', t - interval '1 minute');
  IF (public.ai_quota_user_tier(other, clock_timestamp()) = 'free') IS TRUE THEN okt := okt || 'plan/free:expired-pro-is-free'::text; ELSE badt := badt || ('plan/free:expired-pro-is-free=' || COALESCE(('')::text, 'null')); END IF;
  DELETE FROM public.user_subscriptions WHERE user_id = other;
  INSERT INTO public.user_subscriptions (user_id, plan_type, status, payment_status, start_date, end_date) VALUES (other, 'pro', 'active', 'refunded', t - interval '1 day', t + interval '1 day');
  IF (public.ai_quota_user_tier(other, clock_timestamp()) = 'free') IS TRUE THEN okt := okt || 'plan/free:refunded-pro-is-free'::text; ELSE badt := badt || ('plan/free:refunded-pro-is-free=' || COALESCE(('')::text, 'null')); END IF;
  DELETE FROM public.user_subscriptions WHERE user_id = other;
  INSERT INTO public.user_subscriptions (user_id, plan_type, status, payment_status, start_date, end_date) VALUES (other, 'pro', 'active', 'unpaid', t - interval '1 day', t + interval '1 day');
  IF (public.ai_quota_user_tier(other, clock_timestamp()) = 'free') IS TRUE THEN okt := okt || 'plan/free:unpaid-pro-is-free'::text; ELSE badt := badt || ('plan/free:unpaid-pro-is-free=' || COALESCE(('')::text, 'null')); END IF;
  DELETE FROM public.user_subscriptions WHERE user_id = other;
  INSERT INTO public.user_subscriptions (user_id, plan_type, status, payment_status, start_date, end_date) VALUES (other, 'pro', 'active', 'paid', t + interval '1 hour', t + interval '30 days');
  IF (public.ai_quota_user_tier(other, clock_timestamp()) = 'free') IS TRUE THEN okt := okt || 'plan/free:future-start-pro-is-free'::text; ELSE badt := badt || ('plan/free:future-start-pro-is-free=' || COALESCE(('')::text, 'null')); END IF;
  DELETE FROM public.user_subscriptions WHERE user_id = other;
  INSERT INTO public.user_subscriptions (user_id, plan_type, status, payment_status, start_date, end_date) VALUES (other, 'pro', 'cancelled', 'paid', t - interval '1 day', t + interval '1 day');
  IF (public.ai_quota_user_tier(other, clock_timestamp()) = 'free') IS TRUE THEN okt := okt || 'plan/free:cancelled-pro-is-free'::text; ELSE badt := badt || ('plan/free:cancelled-pro-is-free=' || COALESCE(('')::text, 'null')); END IF;
  DELETE FROM public.user_subscriptions WHERE user_id = other;
  INSERT INTO public.user_subscriptions (user_id, plan_type, status, payment_status, start_date, end_date) VALUES (other, 'pro', 'active', 'paid', t - interval '1 day', NULL);
  IF (public.ai_quota_user_tier(other, clock_timestamp()) = 'free') IS TRUE THEN okt := okt || 'plan/free:open-ended-pro-is-free'::text; ELSE badt := badt || ('plan/free:open-ended-pro-is-free=' || COALESCE(('')::text, 'null')); END IF;
  DELETE FROM public.user_subscriptions WHERE user_id = other;
  INSERT INTO public.user_subscriptions (user_id, plan_type, status, payment_status, start_date, end_date) VALUES (other, 'plus', 'active', 'paid', t - interval '1 day', t + interval '1 day');
  IF (public.ai_quota_user_tier(other, clock_timestamp()) = 'plus') IS TRUE THEN okt := okt || 'plan/plus:active-paid-plus'::text; ELSE badt := badt || ('plan/plus:active-paid-plus=' || COALESCE(('')::text, 'null')); END IF;
  DELETE FROM public.user_subscriptions WHERE user_id = other;
  INSERT INTO public.user_subscriptions (user_id, plan_type, status, payment_status, start_date, end_date) VALUES (other, 'pro', 'active', 'paid', t - interval '1 day', t + interval '1 day');
  IF (public.ai_quota_user_tier(other, clock_timestamp()) = 'pro') IS TRUE THEN okt := okt || 'plan/pro:active-paid-pro'::text; ELSE badt := badt || ('plan/pro:active-paid-pro=' || COALESCE(('')::text, 'null')); END IF;
  IF (public.ai_quota_user_tier(n, clock_timestamp()) = 'free') IS TRUE THEN okt := okt || 'plan/free:another-account-does-not-inherit'::text; ELSE badt := badt || ('plan/free:another-account-does-not-inherit=' || COALESCE(('')::text, 'null')); END IF;
  DELETE FROM public.user_subscriptions WHERE user_id IN (n, other);
  IF (public.ai_quota_user_tier(other, clock_timestamp()) = 'free') IS TRUE THEN okt := okt || 'plan/free:downgrade-returns-to-free'::text; ELSE badt := badt || ('plan/free:downgrade-returns-to-free=' || COALESCE(('')::text, 'null')); END IF;

  -- ===== AI request allowances at their exact boundaries =====
  INSERT INTO public.ai_usage_events (user_id, feature, created_at) SELECT other, 'ask-yaj', ds - interval '1 second' FROM generate_series(1, 12);
  INSERT INTO public.ai_usage_events (user_id, feature, created_at) SELECT other, f, ms - interval '1 second' FROM generate_series(1, 6), unnest(ARRAY['yaj-image','yaj-jobs-ai','yaj-document']) f;
  FOR c IN SELECT * FROM (VALUES ('free','ask-yaj',10),('free','yaj-image',3),('free','yaj-jobs-ai',3),('free','yaj-document',5),
      ('plus','ask-yaj',75),('plus','yaj-image',30),('plus','yaj-jobs-ai',30),('plus','yaj-document',50),
      ('pro','ask-yaj',200),('pro','yaj-image',100),('pro','yaj-jobs-ai',100),('pro','yaj-document',150)) q(tier, feature, lim) LOOP
    DELETE FROM public.user_subscriptions WHERE user_id = other;
    IF c.tier <> 'free' THEN INSERT INTO public.user_subscriptions (user_id, plan_type, status, payment_status, start_date, end_date) VALUES (other, c.tier, 'active', 'paid', t - interval '1 day', t + interval '1 day'); END IF;
    DELETE FROM public.ai_usage_events WHERE user_id = other AND feature = c.feature AND created_at >= t;
    SELECT count(*) INTO u0 FROM public.ai_usage_events e WHERE e.user_id = other AND e.feature = c.feature AND e.created_at >= CASE WHEN c.feature = 'ask-yaj' THEN ds ELSE ms END;
    cnt := 0; ok := true;
    FOR i IN 1..greatest(c.lim - u0, 0) LOOP r := public.reserve_ai_quota(other, c.feature); IF (r->>'allowed')::boolean THEN cnt := cnt + 1; ELSE ok := false; END IF; END LOOP;
    v := public.reserve_ai_quota(other, c.feature);
    IF ok AND cnt = greatest(c.lim - u0, 0) AND NOT (v->>'allowed')::boolean AND (v->>'limit')::int = c.lim AND v->>'tier' = c.tier AND (v->>'remaining')::int = 0
       AND (v->>'resets_at')::timestamptz = (CASE WHEN c.feature = 'ask-yaj' THEN de ELSE me END)
       AND (SELECT count(*) FROM public.ai_usage_events e WHERE e.user_id = other AND e.feature = c.feature AND e.created_at >= t) = cnt
    THEN okt := okt || ('ai/' || c.tier || ':' || c.feature || '-exactly-' || c.lim || '-then-refused-reset-at-utc-boundary');
    ELSE badt := badt || ('ai/' || c.tier || ':' || c.feature || '=' || cnt || '/' || v::text); END IF;
    DELETE FROM public.ai_usage_events WHERE user_id = other AND feature = c.feature AND created_at >= t;
  END LOOP;
  DELETE FROM public.user_subscriptions WHERE user_id = other;
  st := NULL; BEGIN PERFORM public.reserve_ai_quota(other, 'not-a-feature'); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  IF (st = '22023') IS TRUE THEN okt := okt || 'ai/free:unknown-feature-refused'::text; ELSE badt := badt || ('ai/free:unknown-feature-refused=' || COALESCE((st)::text, 'null')); END IF;
  IF (NOT has_function_privilege('authenticated', 'public.reserve_ai_quota(uuid,text)', 'execute') AND NOT has_function_privilege('anon', 'public.reserve_ai_quota(uuid,text)', 'execute') AND NOT has_table_privilege('authenticated', 'public.ai_usage_events', 'insert,update,delete') AND NOT has_table_privilege('authenticated', 'public.user_subscriptions', 'insert,update,delete')) IS TRUE THEN okt := okt || 'ai/free:clients-cannot-call-reservation-or-write-usage'::text; ELSE badt := badt || ('ai/free:clients-cannot-call-reservation-or-write-usage=' || COALESCE(('')::text, 'null')); END IF;

  -- ===== voice seconds =====
  INSERT INTO public.ai_voice_usage (user_id, source, reserved_seconds, actual_seconds, created_at) VALUES (other, 'speech', 1800, 1800, ms - interval '1 second');
  FOR c IN SELECT * FROM (VALUES ('free', 300), ('plus', 3600), ('pro', 10800)) q(tier, lim) LOOP
    DELETE FROM public.user_subscriptions WHERE user_id = other;
    IF c.tier <> 'free' THEN INSERT INTO public.user_subscriptions (user_id, plan_type, status, payment_status, start_date, end_date) VALUES (other, c.tier, 'active', 'paid', t - interval '1 day', t + interval '1 day'); END IF;
    DELETE FROM public.ai_voice_usage WHERE user_id = other AND created_at >= t;
    SELECT COALESCE(sum(COALESCE(actual_seconds, reserved_seconds)), 0) INTO u0 FROM public.ai_voice_usage WHERE user_id = other AND created_at >= ms AND created_at < me;
    rem := greatest(c.lim - u0, 0); ok := true;
    WHILE rem > 0 LOOP r := public.reserve_ai_voice_seconds(other, 'speech', least(rem, 1800)::int); IF NOT (r->>'allowed')::boolean THEN ok := false; END IF; rem := rem - least(rem, 1800); END LOOP;
    v := public.reserve_ai_voice_seconds(other, 'transcribe', 1);
    IF ok AND NOT (v->>'allowed')::boolean AND (v->>'limit')::int = c.lim AND v->>'tier' = c.tier AND (v->>'remaining')::int = 0 AND (v->>'resets_at')::timestamptz = me
    THEN okt := okt || ('voice/' || c.tier || ':exactly-' || c.lim || '-seconds-then-refused');
    ELSE badt := badt || ('voice/' || c.tier || '=' || v::text); END IF;
  END LOOP;
  DELETE FROM public.ai_voice_usage WHERE user_id = other AND created_at >= t;
  DELETE FROM public.user_subscriptions WHERE user_id = other;
  r := public.reserve_ai_voice_seconds(other, 'speech', 200);
  IF ((r->>'allowed')::boolean AND public.settle_ai_voice_seconds((r->>'reservation_id')::uuid, 20) AND ((public.reserve_ai_voice_seconds(other, 'speech', 280))->>'allowed')::boolean AND NOT ((public.reserve_ai_voice_seconds(other, 'speech', 1))->>'allowed')::boolean) IS TRUE THEN okt := okt || 'voice/free:settling-to-measured-length-frees-the-rest'::text; ELSE badt := badt || ('voice/free:settling-to-measured-length-frees-the-rest=' || COALESCE((r)::text, 'null')); END IF;
  IF (NOT public.settle_ai_voice_seconds((r->>'reservation_id')::uuid, 1)) IS TRUE THEN okt := okt || 'voice/free:settle-replay-refused'::text; ELSE badt := badt || ('voice/free:settle-replay-refused=' || COALESCE(('')::text, 'null')); END IF;
  st := NULL; BEGIN PERFORM public.reserve_ai_voice_seconds(other, 'speech', 0); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  IF (st = '22023') IS TRUE THEN okt := okt || 'voice/free:zero-seconds-refused'::text; ELSE badt := badt || ('voice/free:zero-seconds-refused=' || COALESCE((st)::text, 'null')); END IF;
  st := NULL; BEGIN PERFORM public.reserve_ai_voice_seconds(other, 'speech', 1801); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  IF (st = '22023') IS TRUE THEN okt := okt || 'voice/free:over-30-minutes-refused'::text; ELSE badt := badt || ('voice/free:over-30-minutes-refused=' || COALESCE((st)::text, 'null')); END IF;
  st := NULL; BEGIN PERFORM public.reserve_ai_voice_seconds(other, 'call', 5); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  IF (st = '22023') IS TRUE THEN okt := okt || 'voice/free:unknown-source-refused'::text; ELSE badt := badt || ('voice/free:unknown-source-refused=' || COALESCE((st)::text, 'null')); END IF;
  DELETE FROM public.ai_voice_usage WHERE user_id = other AND created_at >= t;

  -- ===== storage bytes (Cloud files + recorded R2 files) =====
  FOR c IN SELECT * FROM (VALUES ('free', 500000000::bigint), ('plus', 5000000000::bigint), ('pro', 20000000000::bigint)) q(tier, lim) LOOP
    DELETE FROM public.user_subscriptions WHERE user_id = other;
    IF c.tier <> 'free' THEN INSERT INTO public.user_subscriptions (user_id, plan_type, status, payment_status, start_date, end_date) VALUES (other, c.tier, 'active', 'paid', t - interval '1 day', t + interval '1 day'); END IF;
    DELETE FROM public.storage_usage_objects WHERE object_key LIKE 'fx-release-test/%';
    SELECT public.yaj_supabase_storage_bytes(other) + public.yaj_r2_charged_bytes(other, NULL) INTO u0;
    IF u0 >= c.lim THEN
      v := public.reserve_storage_bytes(other, 'fx-release-test/a', 1, true);
      IF NOT (v->>'allowed')::boolean AND v->>'reason' = 'allowance_exceeded' AND v->>'tier' = c.tier THEN okt := okt || ('storage/' || c.tier || ':already-over-' || c.lim || '-existing-files-counted-new-upload-refused'); ELSE badt := badt || ('storage/' || c.tier || '=' || v::text); END IF;
    ELSE
      r := public.reserve_storage_bytes(other, 'fx-release-test/a', c.lim - u0, true);
      v := public.reserve_storage_bytes(other, 'fx-release-test/b', 1, true);
      IF (r->>'allowed')::boolean AND (r->>'limit_bytes')::bigint = c.lim AND r->>'tier' = c.tier AND NOT (v->>'allowed')::boolean AND v->>'reason' = 'allowance_exceeded'
      THEN okt := okt || ('storage/' || c.tier || ':exactly-' || c.lim || '-bytes-then-refused'); ELSE badt := badt || ('storage/' || c.tier || '=' || r::text || v::text); END IF;
    END IF;
  END LOOP;
  DELETE FROM public.storage_usage_objects WHERE object_key LIKE 'fx-release-test/%';
  DELETE FROM public.user_subscriptions WHERE user_id = other;
  r := public.reserve_storage_bytes(n, 'fx-release-test/c', 1000, false);
  IF ((r->>'allowed')::boolean AND ((public.reserve_storage_bytes(n, 'fx-release-test/d', 900000000000, false))->>'allowed')::boolean) IS TRUE THEN okt := okt || 'storage/free:switch-off-never-blocks'::text; ELSE badt := badt || ('storage/free:switch-off-never-blocks=' || COALESCE((r)::text, 'null')); END IF;
  DELETE FROM public.storage_usage_objects WHERE object_key = 'fx-release-test/d';
  IF ((public.reserve_storage_bytes(other, 'fx-release-test/c', 1, false))->>'reason' = 'key_recorded_for_another_account') IS TRUE THEN okt := okt || 'storage/free:key-of-another-account-refused'::text; ELSE badt := badt || ('storage/free:key-of-another-account-refused=' || COALESCE(('')::text, 'null')); END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', n, 'role', 'authenticated')::text, true);
  b0 := (public.yaj_my_extended_usage()#>>'{storage,r2_recorded_bytes}')::bigint;
  PERFORM set_config('request.jwt.claims', '{}', true);
  IF (public.confirm_storage_object(n, 'fx-release-test/c', 400)) IS TRUE THEN okt := okt || 'storage/free:signed-put-settles-to-actual-size'::text; ELSE badt := badt || ('storage/free:signed-put-settles-to-actual-size=' || COALESCE(('confirm')::text, 'null')); END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', n, 'role', 'authenticated')::text, true);
  r := public.yaj_my_extended_usage();
  PERFORM set_config('request.jwt.claims', '{}', true);
  IF ((r#>>'{storage,r2_recorded_bytes}')::bigint = b0 - 1000 + 400) IS TRUE THEN okt := okt || 'storage/free:usage-shows-actual-bytes'::text; ELSE badt := badt || ('storage/free:usage-shows-actual-bytes=' || COALESCE((r->'storage')::text, 'null')); END IF;
  ok := public.release_storage_object('fx-release-test/c');
  IF (ok AND NOT EXISTS (SELECT 1 FROM public.storage_usage_objects WHERE object_key = 'fx-release-test/c')) IS TRUE THEN okt := okt || 'storage/free:delete-releases-bytes'::text; ELSE badt := badt || ('storage/free:delete-releases-bytes=' || COALESCE(('')::text, 'null')); END IF;
  INSERT INTO storage.objects (bucket_id, name, owner_id, metadata) VALUES ('media', 'posts/' || n::text || '/fx-size-' || fx::text || '.bin', n::text, '{"size": 123456}');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', n, 'role', 'authenticated')::text, true);
  v := public.yaj_my_extended_usage();
  PERFORM set_config('request.jwt.claims', '{}', true);
  IF ((v#>>'{storage,supabase_bytes}')::bigint = (r#>>'{storage,supabase_bytes}')::bigint + 123456 AND (v#>>'{storage,supabase_bytes}')::bigint = (SELECT COALESCE(sum((metadata->>'size')::bigint), 0) FROM storage.objects WHERE owner_id = n::text AND metadata->>'size' ~ '^[0-9]+$') AND NOT (v#>>'{storage,inventory_complete}')::boolean) IS TRUE THEN okt := okt || 'storage/free:existing-cloud-files-counted-by-owner'::text; ELSE badt := badt || ('storage/free:existing-cloud-files-counted-by-owner=' || COALESCE((v->'storage')::text, 'null')); END IF;
  IF (NOT has_function_privilege('authenticated', 'public.reserve_storage_bytes(uuid,text,bigint,boolean,boolean)', 'execute') AND NOT has_function_privilege('authenticated', 'public.yaj_supabase_storage_bytes(uuid)', 'execute') AND NOT has_table_privilege('authenticated', 'public.storage_usage_objects', 'select,insert,update,delete')) IS TRUE THEN okt := okt || 'storage/free:clients-cannot-call-accounting'::text; ELSE badt := badt || ('storage/free:clients-cannot-call-accounting=' || COALESCE(('')::text, 'null')); END IF;

  -- ===== own-account usage summary =====
  st := NULL; BEGIN PERFORM public.yaj_my_extended_usage(); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  IF (st = '28000') IS TRUE THEN okt := okt || 'usage/free:signed-out-refused'::text; ELSE badt := badt || ('usage/free:signed-out-refused=' || COALESCE((st)::text, 'null')); END IF;
  DELETE FROM public.user_subscriptions WHERE user_id IN (n, other);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true);
  r := public.yaj_my_extended_usage();
  PERFORM set_config('request.jwt.claims', '{}', true);
  IF (r->>'tier' = 'free' AND (r#>>'{voice,limit_seconds}')::int = 300 AND (r#>>'{storage,limit_bytes}')::bigint = 500000000 AND (r#>>'{stations,limit}')::int = 0 AND (r#>>'{stations,enforced}')::boolean AND (r#>>'{voice,resets_at}')::timestamptz = me) IS TRUE THEN okt := okt || 'usage/free:limits-shown'::text; ELSE badt := badt || ('usage/free:limits-shown=' || COALESCE((r)::text, 'null')); END IF;
  DELETE FROM public.user_subscriptions WHERE user_id = other;
  INSERT INTO public.user_subscriptions (user_id, plan_type, status, payment_status, start_date, end_date) VALUES (other, 'plus', 'active', 'paid', t - interval '1 day', t + interval '1 day');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true);
  r := public.yaj_my_extended_usage();
  PERFORM set_config('request.jwt.claims', '{}', true);
  IF (r->>'tier' = 'plus' AND (r#>>'{voice,limit_seconds}')::int = 3600 AND (r#>>'{storage,limit_bytes}')::bigint = 5000000000 AND (r#>>'{stations,limit}')::int = 1 AND (r#>>'{stations,enforced}')::boolean AND (r#>>'{voice,resets_at}')::timestamptz = me) IS TRUE THEN okt := okt || 'usage/plus:limits-shown'::text; ELSE badt := badt || ('usage/plus:limits-shown=' || COALESCE((r)::text, 'null')); END IF;
  DELETE FROM public.user_subscriptions WHERE user_id = other;
  INSERT INTO public.user_subscriptions (user_id, plan_type, status, payment_status, start_date, end_date) VALUES (other, 'pro', 'active', 'paid', t - interval '1 day', t + interval '1 day');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true);
  r := public.yaj_my_extended_usage();
  PERFORM set_config('request.jwt.claims', '{}', true);
  IF (r->>'tier' = 'pro' AND (r#>>'{voice,limit_seconds}')::int = 10800 AND (r#>>'{storage,limit_bytes}')::bigint = 20000000000 AND (r#>>'{stations,limit}')::int = 3 AND (r#>>'{stations,enforced}')::boolean AND (r#>>'{voice,resets_at}')::timestamptz = me) IS TRUE THEN okt := okt || 'usage/pro:limits-shown'::text; ELSE badt := badt || ('usage/pro:limits-shown=' || COALESCE((r)::text, 'null')); END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', n, 'role', 'authenticated')::text, true);
  r := public.yaj_my_extended_usage();
  PERFORM set_config('request.jwt.claims', '{}', true);
  IF (r->>'tier' = 'free' AND (r#>>'{stations,used}')::int = (SELECT count(*) FROM public.radio_stations WHERE owner_user_id = n)) IS TRUE THEN okt := okt || 'usage/free:other-accounts-plan-not-visible'::text; ELSE badt := badt || ('usage/free:other-accounts-plan-not-visible=' || COALESCE((r)::text, 'null')); END IF;
  DELETE FROM public.user_subscriptions WHERE user_id IN (n, other);

  -- ===== 0020 station capacity =====
  IF ((SELECT enforced FROM public.membership_enforcement WHERE feature = 'radio_station_count') AND EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'public.radio_stations'::regclass AND tgname = 'radio_station_capacity_guard' AND tgenabled = 'O')) IS TRUE THEN okt := okt || 'station/all:switch-on-and-trigger-present'::text; ELSE badt := badt || ('station/all:switch-on-and-trigger-present=' || COALESCE(('')::text, 'null')); END IF;
  st := NULL; BEGIN PERFORM public.yaj_my_station_capacity(); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  IF (st = '28000') IS TRUE THEN okt := okt || 'station/all:signed-out-refused'::text; ELSE badt := badt || ('station/all:signed-out-refused=' || COALESCE((st)::text, 'null')); END IF;
  SELECT count(*) INTO b0 FROM public.radio_stations;
  DELETE FROM public.user_subscriptions WHERE user_id IN (n, other);
  SELECT count(*) INTO u0 FROM public.radio_stations WHERE owner_user_id = other; cnt := 0;
  FOR i IN 1..5 LOOP
    BEGIN INSERT INTO public.radio_stations (owner_user_id, name) VALUES (other, 'fx station'); cnt := cnt + 1; EXCEPTION WHEN OTHERS THEN EXIT; END;
  END LOOP;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true);
  r := public.yaj_my_station_capacity();
  PERFORM set_config('request.jwt.claims', '{}', true);
  IF (cnt = greatest(0 - u0, 0) AND NOT (r->>'allowed')::boolean AND (r->>'max_stations')::int = 0 AND r->>'tier' = 'free' AND (r->>'enforced')::boolean) IS TRUE THEN okt := okt || 'station/free:exactly-0-then-refused'::text; ELSE badt := badt || ('station/free:exactly-0-then-refused=' || COALESCE((cnt || ' ' || r::text)::text, 'null')); END IF;
  DELETE FROM public.user_subscriptions WHERE user_id = other;
  INSERT INTO public.user_subscriptions (user_id, plan_type, status, payment_status, start_date, end_date) VALUES (other, 'plus', 'active', 'paid', t - interval '1 day', t + interval '1 day');
  SELECT count(*) INTO u0 FROM public.radio_stations WHERE owner_user_id = other; cnt := 0;
  FOR i IN 1..5 LOOP
    BEGIN INSERT INTO public.radio_stations (owner_user_id, name) VALUES (other, 'fx station'); cnt := cnt + 1; EXCEPTION WHEN OTHERS THEN EXIT; END;
  END LOOP;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true);
  r := public.yaj_my_station_capacity();
  PERFORM set_config('request.jwt.claims', '{}', true);
  IF (cnt = greatest(1 - u0, 0) AND NOT (r->>'allowed')::boolean AND (r->>'max_stations')::int = 1 AND r->>'tier' = 'plus' AND (r->>'enforced')::boolean) IS TRUE THEN okt := okt || 'station/plus:exactly-1-then-refused'::text; ELSE badt := badt || ('station/plus:exactly-1-then-refused=' || COALESCE((cnt || ' ' || r::text)::text, 'null')); END IF;
  DELETE FROM public.user_subscriptions WHERE user_id = other;
  INSERT INTO public.user_subscriptions (user_id, plan_type, status, payment_status, start_date, end_date) VALUES (other, 'pro', 'active', 'paid', t - interval '1 day', t + interval '1 day');
  SELECT count(*) INTO u0 FROM public.radio_stations WHERE owner_user_id = other; cnt := 0;
  FOR i IN 1..5 LOOP
    BEGIN INSERT INTO public.radio_stations (owner_user_id, name) VALUES (other, 'fx station'); cnt := cnt + 1; EXCEPTION WHEN OTHERS THEN EXIT; END;
  END LOOP;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true);
  r := public.yaj_my_station_capacity();
  PERFORM set_config('request.jwt.claims', '{}', true);
  IF (cnt = greatest(3 - u0, 0) AND NOT (r->>'allowed')::boolean AND (r->>'max_stations')::int = 3 AND r->>'tier' = 'pro' AND (r->>'enforced')::boolean) IS TRUE THEN okt := okt || 'station/pro:exactly-3-then-refused'::text; ELSE badt := badt || ('station/pro:exactly-3-then-refused=' || COALESCE((cnt || ' ' || r::text)::text, 'null')); END IF;
  DELETE FROM public.user_subscriptions WHERE user_id IN (n, other);
  SELECT count(*) INTO u0 FROM public.radio_stations WHERE owner_user_id = other;
  st := NULL; BEGIN UPDATE public.radio_stations SET tagline = 'fx edit' WHERE owner_user_id = other; EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  IF (st IS NULL AND u0 >= 3 AND (SELECT count(*) FROM public.radio_stations WHERE owner_user_id = other AND tagline = 'fx edit') = u0) IS TRUE THEN okt := okt || 'station/free:downgrade-keeps-and-can-edit-existing'::text; ELSE badt := badt || ('station/free:downgrade-keeps-and-can-edit-existing=' || COALESCE((st || ' ' || u0)::text, 'null')); END IF;
  st := NULL; BEGIN INSERT INTO public.radio_stations (owner_user_id, name) VALUES (other, 'fx station'); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  IF (st IS NOT NULL AND (SELECT count(*) FROM public.radio_stations WHERE owner_user_id = other) = u0) IS TRUE THEN okt := okt || 'station/free:downgrade-cannot-add-more'::text; ELSE badt := badt || ('station/free:downgrade-cannot-add-more=' || COALESCE((st)::text, 'null')); END IF;
  st := NULL; BEGIN UPDATE public.radio_stations SET owner_user_id = n WHERE id = (SELECT id FROM public.radio_stations WHERE owner_user_id = other LIMIT 1); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  IF (st IS NOT NULL) IS TRUE THEN okt := okt || 'station/free:transfer-to-a-full-account-refused'::text; ELSE badt := badt || ('station/free:transfer-to-a-full-account-refused=' || COALESCE((st)::text, 'null')); END IF;
  IF ((SELECT count(*) FROM public.radio_stations WHERE owner_user_id <> other) = b0 - (SELECT count(*) FROM public.radio_stations WHERE owner_user_id = other AND name <> 'fx station')) IS TRUE THEN okt := okt || 'station/all:existing-stations-untouched'::text; ELSE badt := badt || ('station/all:existing-stations-untouched=' || COALESCE((b0)::text, 'null')); END IF;
  DELETE FROM public.radio_stations WHERE owner_user_id = other AND name = 'fx station';

  -- ===== 0022 broadcast hosting budget =====
  IF (NOT has_function_privilege('authenticated', 'public.broadcast_host_reserve(uuid,text)', 'execute') AND NOT has_function_privilege('authenticated', 'public.broadcast_host_finish(uuid,text,uuid)', 'execute') AND NOT has_table_privilege('authenticated', 'public.broadcast_host_sessions', 'select,insert,update,delete') AND NOT has_function_privilege('anon', 'public.yaj_my_hosting_usage()', 'execute')) IS TRUE THEN okt := okt || 'hosting/all:clients-cannot-reserve-or-read-ledger'::text; ELSE badt := badt || ('hosting/all:clients-cannot-reserve-or-read-ledger=' || COALESCE(('')::text, 'null')); END IF;
  st := NULL; BEGIN PERFORM public.yaj_my_hosting_usage(); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  IF (st IS NOT NULL) IS TRUE THEN okt := okt || 'hosting/all:signed-out-refused'::text; ELSE badt := badt || ('hosting/all:signed-out-refused=' || COALESCE((st)::text, 'null')); END IF;
  st := NULL; BEGIN PERFORM public.broadcast_host_reserve(other, 'bad room!'); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  IF (st IS NOT NULL) IS TRUE THEN okt := okt || 'hosting/all:bad-room-name-refused'::text; ELSE badt := badt || ('hosting/all:bad-room-name-refused=' || COALESCE((st)::text, 'null')); END IF;
  r := public.broadcast_host_reserve(other, 'pod_fx_a'); s := (r->>'session_id')::uuid;
  IF ((r->>'allowed')::boolean AND (r->>'expires_at')::timestamptz <= me AND ((r->>'expires_at')::timestamptz = me OR abs(extract(epoch FROM (r->>'expires_at')::timestamptz - clock_timestamp()) - 7200) < 5)) IS TRUE THEN okt := okt || 'hosting/free:first-broadcast-gets-2-hours-capped-at-month-end'::text; ELSE badt := badt || ('hosting/free:first-broadcast-gets-2-hours-capped-at-month-end=' || COALESCE((r)::text, 'null')); END IF;
  IF (public.broadcast_host_reserve(other, 'pod_fx_a') = r) IS TRUE THEN okt := okt || 'hosting/free:reconnect-keeps-same-session-and-end-time'::text; ELSE badt := badt || ('hosting/free:reconnect-keeps-same-session-and-end-time=' || COALESCE((r)::text, 'null')); END IF;
  IF (public.broadcast_host_reserve(other, 'pod_fx_b')->>'reason' = 'another_broadcast_active') IS TRUE THEN okt := okt || 'hosting/free:second-room-refused-while-live'::text; ELSE badt := badt || ('hosting/free:second-room-refused-while-live=' || COALESCE(('')::text, 'null')); END IF;
  st := NULL; BEGIN INSERT INTO public.broadcast_host_sessions (host_id, room, started_at, expires_at) VALUES (other, 'pod_fx_b', clock_timestamp(), clock_timestamp() + interval '1 hour'); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  IF (st = '23505') IS TRUE THEN okt := okt || 'hosting/free:simultaneous-second-session-impossible'::text; ELSE badt := badt || ('hosting/free:simultaneous-second-session-impossible=' || COALESCE((st)::text, 'null')); END IF;
  st := NULL; BEGIN INSERT INTO public.broadcast_host_sessions (host_id, room, started_at, expires_at) VALUES (n, 'pod_fx_a', clock_timestamp(), clock_timestamp() + interval '1 hour'); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  IF (st = '23505') IS TRUE THEN okt := okt || 'hosting/free:room-cannot-have-two-hosts'::text; ELSE badt := badt || ('hosting/free:room-cannot-have-two-hosts=' || COALESCE((st)::text, 'null')); END IF;
  IF (NOT public.broadcast_host_finish(n, 'pod_fx_a', s)) IS TRUE THEN okt := okt || 'hosting/free:another-account-cannot-end-it'::text; ELSE badt := badt || ('hosting/free:another-account-cannot-end-it=' || COALESCE(('')::text, 'null')); END IF;
  IF (public.broadcast_host_finish(other, 'pod_fx_a', s) AND NOT public.broadcast_host_finish(other, 'pod_fx_a', s)) IS TRUE THEN okt := okt || 'hosting/free:end-then-replay'::text; ELSE badt := badt || ('hosting/free:end-then-replay=' || COALESCE(('')::text, 'null')); END IF;
  IF t - interval '4 hours' < ms THEN skipped := skipped + 6;
  ELSE
    INSERT INTO public.broadcast_host_sessions (host_id, room, started_at, expires_at, ended_at) VALUES (other, 'pod_fx_old1', t - interval '3 hours', t - interval '1 hour', t - interval '90 minutes');
    PERFORM set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true);
    r := public.yaj_my_hosting_usage();
    PERFORM set_config('request.jwt.claims', '{}', true);
    IF ((r->>'used_seconds')::int BETWEEN 5400 AND 5403 AND (r->>'limit_seconds')::int = 7200 AND (r->>'resets_at')::timestamptz = me) IS TRUE THEN okt := okt || 'hosting/free:time-accumulates-from-server-clock-ended-early-counts-less'::text; ELSE badt := badt || ('hosting/free:time-accumulates-from-server-clock-ended-early-counts-less=' || COALESCE((r)::text, 'null')); END IF;
    r := public.broadcast_host_reserve(other, 'pod_fx_c'); s := (r->>'session_id')::uuid;
    IF ((r->>'allowed')::boolean AND extract(epoch FROM (r->>'expires_at')::timestamptz - clock_timestamp()) BETWEEN 1790 AND 1800) IS TRUE THEN okt := okt || 'hosting/free:restart-gets-only-the-remaining-time'::text; ELSE badt := badt || ('hosting/free:restart-gets-only-the-remaining-time=' || COALESCE((r)::text, 'null')); END IF;
    PERFORM public.broadcast_host_finish(other, 'pod_fx_c', s);
    INSERT INTO public.broadcast_host_sessions (host_id, room, started_at, expires_at, ended_at) VALUES (other, 'pod_fx_old2', t - interval '50 minutes', t - interval '10 minutes', t - interval '20 minutes');
    r := public.broadcast_host_reserve(other, 'pod_fx_e');
    IF (NOT (r->>'allowed')::boolean AND r->>'reason' = 'hosting_allowance_exhausted' AND (r->>'resets_at')::timestamptz = me) IS TRUE THEN okt := okt || 'hosting/free:2-hours-used-then-refused-until-next-utc-month'::text; ELSE badt := badt || ('hosting/free:2-hours-used-then-refused-until-next-utc-month=' || COALESCE((r)::text, 'null')); END IF;
    DELETE FROM public.user_subscriptions WHERE user_id = other;
  INSERT INTO public.user_subscriptions (user_id, plan_type, status, payment_status, start_date, end_date) VALUES (other, 'plus', 'active', 'paid', t - interval '1 day', t + interval '1 day');
    r := public.broadcast_host_reserve(other, 'pod_fx_f'); s := (r->>'session_id')::uuid;
    PERFORM set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true);
    v := public.yaj_my_hosting_usage();
    PERFORM set_config('request.jwt.claims', '{}', true);
    IF ((r->>'allowed')::boolean AND (v->>'limit_seconds')::int = 72000 AND (v->>'used_seconds')::int BETWEEN 7200 AND 7210) IS TRUE THEN okt := okt || 'hosting/plus:20-hours-allowance'::text; ELSE badt := badt || ('hosting/plus:20-hours-allowance=' || COALESCE((v)::text, 'null')); END IF;
    PERFORM public.broadcast_host_finish(other, 'pod_fx_f', s);
    DELETE FROM public.user_subscriptions WHERE user_id = other;
  INSERT INTO public.user_subscriptions (user_id, plan_type, status, payment_status, start_date, end_date) VALUES (other, 'pro', 'active', 'paid', t - interval '1 day', t + interval '1 day');
    PERFORM set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true);
    v := public.yaj_my_hosting_usage();
    PERFORM set_config('request.jwt.claims', '{}', true);
    IF ((v->>'limit_seconds')::int = 216000 AND (v->>'remaining_seconds')::int = 216000 - (v->>'used_seconds')::int) IS TRUE THEN okt := okt || 'hosting/pro:60-hours-allowance'::text; ELSE badt := badt || ('hosting/pro:60-hours-allowance=' || COALESCE((v)::text, 'null')); END IF;
    DELETE FROM public.user_subscriptions WHERE user_id IN (n, other);
    IF (public.broadcast_host_reserve(other, 'pod_fx_g')->>'reason' = 'hosting_allowance_exhausted') IS TRUE THEN okt := okt || 'hosting/free:downgrade-returns-to-2-hours'::text; ELSE badt := badt || ('hosting/free:downgrade-returns-to-2-hours=' || COALESCE(('')::text, 'null')); END IF;
  END IF;
  INSERT INTO public.broadcast_host_sessions (host_id, room, started_at, expires_at) VALUES (n, 'pod_fx_stale', t - interval '20 minutes', t - interval '10 minutes');
  IF (public.broadcast_host_reserve(n, 'pod_fx_stale')->>'reason' = 'previous_broadcast_expiring' AND public.broadcast_host_reserve(n, 'pod_fx_new')->>'reason' = 'previous_broadcast_expiring') IS TRUE THEN okt := okt || 'hosting/free:expired-broadcast-blocks-a-new-one-until-closed'::text; ELSE badt := badt || ('hosting/free:expired-broadcast-blocks-a-new-one-until-closed=' || COALESCE(('')::text, 'null')); END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', n, 'role', 'authenticated')::text, true);
  v := public.yaj_my_hosting_usage();
  PERFORM set_config('request.jwt.claims', '{}', true);
  IF ((v->>'used_seconds')::int = 600) IS TRUE THEN okt := okt || 'hosting/free:unclosed-broadcast-uses-only-its-reserved-window'::text; ELSE badt := badt || ('hosting/free:unclosed-broadcast-uses-only-its-reserved-window=' || COALESCE((v)::text, 'null')); END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
  v := public.yaj_my_hosting_usage();
  PERFORM set_config('request.jwt.claims', '{}', true);
  IF ((v->>'used_seconds')::int = 0) IS TRUE THEN okt := okt || 'hosting/free:other-accounts-time-not-visible'::text; ELSE badt := badt || ('hosting/free:other-accounts-time-not-visible=' || COALESCE((v)::text, 'null')); END IF;

  SELECT string_agg(k || ' ' || p || '/' || f, ', ' ORDER BY k) INTO summary FROM (
    SELECT k, sum(p) p, sum(f) f FROM (
      SELECT split_part(tg, ':', 1) k, 1 p, 0 f FROM unnest(okt) tg
      UNION ALL SELECT split_part(tg, ':', 1), 0, 1 FROM unnest(badt) tg) q GROUP BY k) g;
  RAISE EXCEPTION 'RELEASE2_TEST passed=% failed=% skipped=% | pass/fail by area and plan: % | failures: %',
    COALESCE(array_length(okt, 1), 0), COALESCE(array_length(badt, 1), 0), skipped, summary, COALESCE(array_to_string(badt, ' ;; '), 'none');
END $$;
