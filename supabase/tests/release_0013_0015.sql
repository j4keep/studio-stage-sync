-- Release self-test for migrations 0013 (employer application updates), 0014
-- (membership usage read) and 0015 (release safety guards). Everything runs in
-- one transaction that always ends in an exception, so no row is ever saved and
-- no notification is sent. Expected final message:
-- "RELEASE_TEST passed=<n> failed=0". Run with a privileged connection (the
-- backend SQL tool); the sandbox role cannot call these functions.
DO $$
DECLARE
  n uuid; other uuid; adm uuid;
  jn uuid; jo uuid; a1 uuid; a2 uuid; a3 uuid; a4 uuid; g uuid;
  r jsonb; it jsonb; before jsonb; after jsonb; v jsonb;
  ok int := 0; bad int := 0; log text := '';
  t timestamptz := statement_timestamp();
  ds timestamptz := date_trunc('day', statement_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  ms timestamptz := date_trunc('month', statement_timestamp() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC';
  de timestamptz; me timestamptz;
  st text; rc int; nb bigint; ev bigint; sb bigint; u0 int; i0 int; lim int;
  c record; sig text; pol public.account_safety_policies;
BEGIN
  de := (date_trunc('day', t AT TIME ZONE 'UTC') + interval '1 day') AT TIME ZONE 'UTC';
  me := (date_trunc('month', t AT TIME ZONE 'UTC') + interval '1 month') AT TIME ZONE 'UTC';
  SELECT ur.user_id INTO adm FROM public.user_roles ur WHERE ur.role = 'admin' LIMIT 1;
  SELECT u.id INTO n FROM public.users u
    WHERE NOT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = u.id) ORDER BY u.created_at LIMIT 1;
  SELECT u.id INTO other FROM public.users u
    WHERE u.id <> n AND NOT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = u.id) ORDER BY u.created_at DESC LIMIT 1;
  IF n IS NULL OR other IS NULL OR adm IS NULL THEN RAISE EXCEPTION 'RELEASE_TEST no fixture accounts'; END IF;
  IF EXISTS (SELECT 1 FROM public.user_subscriptions) THEN RAISE EXCEPTION 'RELEASE_TEST refuses to run: memberships exist'; END IF;
  PERFORM set_config('request.jwt.claims', '{}', true);

  INSERT INTO public.job_listings (employer_id, title, description, category, employment_type, status)
    VALUES (n, 'fx job n', 'fixture', 'other', 'full_time', 'open') RETURNING id INTO jn;
  INSERT INTO public.job_listings (employer_id, title, description, category, employment_type, status)
    VALUES (other, 'fx job o', 'fixture', 'other', 'full_time', 'open') RETURNING id INTO jo;
  INSERT INTO public.job_applications (job_id, applicant_id, status, anonymous_mode, full_name, email, phone, references_json)
    VALUES (jn, other, 'applied', true, 'FX Secret', 'fx@secret.test', '555', '{"keep":"me"}') RETURNING id INTO a1;
  INSERT INTO public.job_applications (job_id, applicant_id, status) VALUES (jn, adm, 'withdrawn') RETURNING id INTO a2;
  INSERT INTO public.job_applications (job_id, applicant_id, status) VALUES (jo, n, 'applied') RETURNING id INTO a3;
  SELECT count(*) INTO nb FROM public.notifications;
  SELECT to_jsonb(a) INTO before FROM public.job_applications a WHERE a.id = a1;
  sig := 'public.yaj_employer_update_application(uuid,text,jsonb)';

  -- ===== 0013 =====
  IF NOT has_function_privilege('anon', sig, 'execute') AND has_function_privilege('authenticated', sig, 'execute')
     AND (SELECT p.prosecdef AND p.proconfig = ARRAY['search_path=""'] FROM pg_proc p WHERE p.oid = sig::regprocedure)
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 13-privs'; END IF;

  EXECUTE 'SET LOCAL ROLE anon';
  st := NULL; BEGIN PERFORM public.yaj_employer_update_application(a1, 'reviewing'); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  EXECUTE 'RESET ROLE';
  IF st = '42501' THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 13-anon-call:' || COALESCE(st, 'ran'); END IF;

  st := NULL; BEGIN PERFORM public.yaj_employer_update_application(a1, 'reviewing'); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  IF st = '28000' THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 13-no-user:' || COALESCE(st, 'ran'); END IF;

  -- non-owner (an admin) and the applicant themself
  PERFORM set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
  st := NULL; BEGIN PERFORM public.yaj_employer_update_application(a1, 'reviewing'); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  IF st = '42501' THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 13-nonowner:' || COALESCE(st, 'ran'); END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true);
  st := NULL; BEGIN PERFORM public.yaj_employer_update_application(a1, 'hired'); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  IF st = '42501' AND (SELECT to_jsonb(a) FROM public.job_applications a WHERE a.id = a1) = before
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 13-applicant-self:' || COALESCE(st, 'ran'); END IF;

  -- owner from here on
  PERFORM set_config('request.jwt.claims', json_build_object('sub', n, 'role', 'authenticated')::text, true);
  FOR c IN SELECT * FROM (VALUES ('applied'), ('withdrawn'), ('bogus'), (NULL)) x(s) LOOP
    st := NULL; BEGIN PERFORM public.yaj_employer_update_application(a1, c.s); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
    IF st = '22023' THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 13-bad-status-' || COALESCE(c.s, 'null') || ':' || COALESCE(st, 'ran'); END IF;
  END LOOP;
  st := NULL; BEGIN PERFORM public.yaj_employer_update_application(a3, 'hired'); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  IF st = '42501' AND (SELECT status FROM public.job_applications WHERE id = a3) = 'applied'
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 13-other-employers-job:' || COALESCE(st, 'ran'); END IF;

  r := public.yaj_employer_update_application(a1, 'reviewing');
  SELECT to_jsonb(a) INTO after FROM public.job_applications a WHERE a.id = a1;
  IF r = jsonb_build_object('id', a1, 'status', 'reviewing', 'invite', NULL)
     AND after->>'status' = 'reviewing' AND (after - 'status' - 'updated_at') = (before - 'status' - 'updated_at')
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 13-status-only:' || r::text; END IF;

  st := NULL; BEGIN PERFORM public.yaj_employer_update_application(a1, 'offered', '{}'::jsonb); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  IF st = '22023' THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 13-unexpected-invite:' || COALESCE(st, 'ran'); END IF;

  FOR c IN SELECT * FROM (VALUES
      ('null', NULL::jsonb),
      ('array', '[]'::jsonb),
      ('kind', jsonb_build_object('at', t + interval '2 days', 'join_deadline', t + interval '3 days', 'call_kind', 'phone')),
      ('past', jsonb_build_object('at', t - interval '1 minute', 'join_deadline', t + interval '3 days', 'call_kind', 'video')),
      ('deadline', jsonb_build_object('at', t + interval '2 days', 'join_deadline', t + interval '2 days', 'call_kind', 'video')),
      ('no-deadline', jsonb_build_object('at', t + interval '2 days', 'call_kind', 'video')),
      ('infinity', jsonb_build_object('at', 'infinity', 'join_deadline', 'infinity', 'call_kind', 'video')),
      ('garbage', jsonb_build_object('at', 'not a date', 'join_deadline', t + interval '3 days', 'call_kind', 'video')),
      ('http', jsonb_build_object('at', t + interval '2 days', 'join_deadline', t + interval '3 days', 'call_kind', 'video', 'external_url', 'http://x.test')),
      ('js', jsonb_build_object('at', t + interval '2 days', 'join_deadline', t + interval '3 days', 'call_kind', 'video', 'external_url', 'javascript:alert(1)')),
      ('space', jsonb_build_object('at', t + interval '2 days', 'join_deadline', t + interval '3 days', 'call_kind', 'video', 'external_url', 'https://a b')),
      ('long', jsonb_build_object('at', t + interval '2 days', 'join_deadline', t + interval '3 days', 'call_kind', 'video', 'external_url', 'https://x.test/' || repeat('a', 2048)))
    ) x(label, inv)
  LOOP
    st := NULL; BEGIN PERFORM public.yaj_employer_update_application(a1, 'interview', c.inv); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
    IF st LIKE '22%' AND (SELECT status FROM public.job_applications WHERE id = a1) = 'reviewing'
    THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 13-invite-' || c.label || ':' || COALESCE(st, 'ran'); END IF;
  END LOOP;

  r := public.yaj_employer_update_application(a1, 'interview', jsonb_build_object(
    'at', t + interval '2 days', 'join_deadline', t + interval '2 days 30 minutes', 'call_kind', 'video',
    'external_url', 'https://meet.example.test/x', 'room', 'evil-room', 'invited_at', '1999-01-01', 'extra', 'x'));
  SELECT to_jsonb(a) INTO after FROM public.job_applications a WHERE a.id = a1;
  IF r->>'status' = 'interview' AND r->>'id' = a1::text
     AND r->'invite'->>'room' = 'job-interview-' || a1::text AND r->'invite'->>'call_kind' = 'video'
     AND r->'invite'->>'external_url' = 'https://meet.example.test/x'
     AND (r->'invite'->>'at')::timestamptz = t + interval '2 days'
     AND (r->'invite'->>'invited_at')::timestamptz > t - interval '1 hour'
     AND (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(r->'invite') k)
         = ARRAY['at','call_kind','external_url','invited_at','join_deadline','room']
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 13-interview-response:' || r::text; END IF;
  IF after->>'status' = 'interview' AND after->>'applicant_accepted' = 'false'
     AND after->'references_json'->>'keep' = 'me' AND after->'references_json'->'yaj_interview' = r->'invite'
     AND (after - 'status' - 'updated_at' - 'applicant_accepted' - 'references_json')
       = (before - 'status' - 'updated_at' - 'applicant_accepted' - 'references_json')
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 13-interview-row'; END IF;

  st := NULL; BEGIN PERFORM public.yaj_employer_update_application(a2, 'reviewing'); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  IF st = '22023' AND (SELECT status FROM public.job_applications WHERE id = a2) = 'withdrawn'
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 13-withdrawn:' || COALESCE(st, 'ran'); END IF;

  -- employer under the real signed-in role: no raw read, no raw write
  EXECUTE 'SET LOCAL ROLE authenticated';
  SELECT count(*) INTO rc FROM public.job_applications WHERE job_id = jn;
  IF rc = 0 THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 13-raw-select:' || rc; END IF;
  UPDATE public.job_applications SET status = 'hired' WHERE id = a1; GET DIAGNOSTICS rc = ROW_COUNT;
  IF rc = 0 THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 13-raw-update:' || rc; END IF;
  SELECT x INTO v FROM public.yaj_employer_applications(jn) x WHERE x->>'id' = a1::text;
  EXECUTE 'RESET ROLE';
  IF v->>'full_name' = 'Anonymous applicant' AND v->>'email' IS NULL AND v->>'phone' IS NULL AND v->>'status' = 'interview'
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 13-masked-read'; END IF;
  IF (SELECT count(*) FROM public.notifications) = nb THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 13-no-db-notification'; END IF;

  -- ===== 0015 applicant guard =====
  PERFORM set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  UPDATE public.job_applications SET applicant_accepted = true WHERE id = a1; GET DIAGNOSTICS rc = ROW_COUNT;
  EXECUTE 'RESET ROLE';
  IF rc = 1 AND (SELECT applicant_accepted FROM public.job_applications WHERE id = a1)
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 15-accept:' || rc; END IF;
  FOR c IN SELECT * FROM (VALUES
      ('hired', 'status = ''hired'''),
      ('employer-accepted', 'employer_accepted = true'),
      ('interview-edit', 'references_json = jsonb_set(references_json, ''{yaj_interview,at}'', ''"2000-01-01"'')'),
      ('interview-drop', 'references_json = ''[]'''),
      ('move-job', 'job_id = ''' || jo::text || '''')
    ) x(label, setter)
  LOOP
    st := NULL; BEGIN EXECUTE 'UPDATE public.job_applications SET ' || c.setter || ' WHERE id = $1' USING a1; EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
    IF st = '42501' THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 15-applicant-' || c.label || ':' || COALESCE(st, 'ran'); END IF;
  END LOOP;
  UPDATE public.job_applications SET status = 'withdrawn' WHERE id = a1;
  IF (SELECT status FROM public.job_applications WHERE id = a1) = 'withdrawn' THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 15-withdraw'; END IF;
  st := NULL; BEGIN UPDATE public.job_applications SET status = 'reviewing' WHERE id = a1; EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  IF st = '42501' THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 15-revive:' || COALESCE(st, 'ran'); END IF;
  st := NULL; BEGIN INSERT INTO public.job_applications (job_id, applicant_id, status) VALUES (jo, other, 'hired'); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  IF st = '42501' THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 15-insert-hired:' || COALESCE(st, 'ran'); END IF;
  INSERT INTO public.job_applications (job_id, applicant_id, status, references_json)
    VALUES (jo, other, 'reviewing', '{"yaj_interview":{"x":1},"keep":1}') RETURNING id INTO a4;
  IF (SELECT references_json FROM public.job_applications WHERE id = a4) = '{"keep":1}'::jsonb
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 15-insert-forged-interview'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', n, 'role', 'authenticated')::text, true);
  st := NULL; BEGIN PERFORM public.yaj_employer_update_application(a1, 'reviewing'); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  IF st = '22023' AND (SELECT status FROM public.job_applications WHERE id = a1) = 'withdrawn'
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 13-no-revival:' || COALESCE(st, 'ran'); END IF;

  -- ===== 0014 =====
  sig := 'public.yaj_my_membership_usage()';
  IF NOT has_function_privilege('anon', sig, 'execute') AND has_function_privilege('authenticated', sig, 'execute')
     AND (SELECT p.prosecdef AND p.pronargs = 0 AND p.provolatile = 's' AND p.proconfig = ARRAY['search_path=""'] FROM pg_proc p WHERE p.oid = sig::regprocedure)
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 14-privs'; END IF;
  EXECUTE 'SET LOCAL ROLE anon';
  st := NULL; BEGIN PERFORM public.yaj_my_membership_usage(); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  EXECUTE 'RESET ROLE';
  IF st = '42501' THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 14-anon-call:' || COALESCE(st, 'ran'); END IF;
  PERFORM set_config('request.jwt.claims', '{}', true);
  st := NULL; BEGIN PERFORM public.yaj_my_membership_usage(); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  IF st = '28000' THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 14-no-user:' || COALESCE(st, 'ran'); END IF;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', n, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO ev FROM public.ai_usage_events;
  EXECUTE 'SET LOCAL ROLE authenticated';
  r := public.yaj_my_membership_usage();
  EXECUTE 'RESET ROLE';
  SELECT count(*) INTO u0 FROM public.ai_usage_events e WHERE e.user_id = n AND e.feature = 'ask-yaj' AND e.created_at >= ds AND e.created_at < de;
  SELECT count(*) INTO i0 FROM public.ai_usage_events e WHERE e.user_id = n AND e.feature = 'yaj-image' AND e.created_at >= ms AND e.created_at < me;
  SELECT x INTO it FROM jsonb_array_elements(r->'requests') x WHERE x->>'feature' = 'ask-yaj';
  IF r->>'tier' = 'free' AND (r->>'as_of')::timestamptz = t
     AND jsonb_array_length(r->'requests') = (SELECT count(*) FROM public.ai_quota_limits WHERE tier = 'free')
     AND (it->>'limit')::int = 10 AND (it->>'used')::int = u0 AND (it->>'remaining')::int = greatest(10 - u0, 0)
     AND (it->>'resets_at')::timestamptz = de
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 14-free:' || r::text; END IF;
  IF (SELECT count(*) FROM public.ai_usage_events) = ev THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 14-read-only'; END IF;

  -- UTC boundaries and cross-account rows
  INSERT INTO public.ai_usage_events (user_id, feature, created_at) VALUES
    (n, 'ask-yaj', ds), (n, 'ask-yaj', ds - interval '1 microsecond'),
    (other, 'ask-yaj', t), (adm, 'ask-yaj', t),
    (n, 'yaj-image', ms), (n, 'yaj-image', ms - interval '1 microsecond'), (other, 'yaj-image', t);
  r := public.yaj_my_membership_usage();
  SELECT x INTO it FROM jsonb_array_elements(r->'requests') x WHERE x->>'feature' = 'ask-yaj';
  IF (it->>'used')::int = u0 + 1 THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 14-day-boundary:' || it::text; END IF;
  SELECT x INTO it FROM jsonb_array_elements(r->'requests') x WHERE x->>'feature' = 'yaj-image';
  IF (it->>'used')::int = i0 + 1 AND (it->>'limit')::int = 3 AND (it->>'resets_at')::timestamptz = me
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 14-month-boundary:' || it::text; END IF;
  INSERT INTO public.ai_usage_events (user_id, feature, created_at) SELECT n, 'ask-yaj', t FROM generate_series(1, 500);
  r := public.yaj_my_membership_usage();
  SELECT x INTO it FROM jsonb_array_elements(r->'requests') x WHERE x->>'feature' = 'ask-yaj';
  IF (it->>'used')::int = u0 + 501 AND (it->>'remaining')::int = 0 THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 14-over-limit:' || it::text; END IF;

  -- tiers (rows exist only inside this cancelled transaction)
  FOR c IN SELECT * FROM (VALUES
      ('plus', n, 'plus', 'active', 'paid', t - interval '1 day', t + interval '1 day', 'plus', 75),
      ('pro', n, 'pro', 'active', 'paid', t - interval '1 day', t + interval '1 day', 'pro', 200),
      ('pro-starts-now', n, 'pro', 'active', 'paid', t, t + interval '1 day', 'pro', 200),
      ('pro-ends-now', n, 'pro', 'active', 'paid', t - interval '30 days', t, 'free', 10),
      ('pro-expired', n, 'pro', 'active', 'paid', t - interval '40 days', t - interval '1 second', 'free', 10),
      ('pro-refunded', n, 'pro', 'active', 'refunded', t - interval '1 day', t + interval '1 day', 'free', 10),
      ('pro-unpaid', n, 'pro', 'active', 'unpaid', t - interval '1 day', t + interval '1 day', 'free', 10),
      ('pro-cancelled', n, 'pro', 'cancelled', 'paid', t - interval '1 day', t + interval '1 day', 'free', 10),
      ('pro-future', n, 'pro', 'active', 'paid', t + interval '1 hour', t + interval '30 days', 'free', 10),
      ('pro-other-account', other, 'pro', 'active', 'paid', t - interval '1 day', t + interval '1 day', 'free', 10)
    ) x(label, who, plan, s, pay, sd, ed, want, want_limit)
  LOOP
    INSERT INTO public.user_subscriptions (user_id, plan_type, status, payment_status, start_date, end_date)
      VALUES (c.who, c.plan, c.s, c.pay, c.sd, c.ed);
    SELECT count(*) INTO sb FROM public.user_subscriptions;
    r := public.yaj_my_membership_usage();
    SELECT x INTO it FROM jsonb_array_elements(r->'requests') x WHERE x->>'feature' = 'ask-yaj';
    IF r->>'tier' = c.want AND (it->>'limit')::int = c.want_limit AND (it->>'used')::int = u0 + 501
       AND (SELECT count(*) FROM public.user_subscriptions) = sb
    THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 14-tier-' || c.label || ':' || (r->>'tier'); END IF;
    DELETE FROM public.user_subscriptions WHERE user_id IN (n, other);
  END LOOP;

  -- ===== 0015 parent lock =====
  PERFORM set_config('request.jwt.claims', '{}', true);
  INSERT INTO public.account_safety_policies (user_id) VALUES (other) ON CONFLICT (user_id) DO NOTHING;
  UPDATE public.account_safety_policies SET parent_account_id = n, daily_social_limit_minutes = 60,
    games_daily_limit_minutes = 30, quiet_hours_enabled = true, quiet_hours_start = '22:00', quiet_hours_end = '06:00',
    social_minutes_used_today = 0 WHERE user_id = other;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  UPDATE public.account_safety_policies SET parent_account_id = NULL, daily_social_limit_minutes = NULL,
    games_daily_limit_minutes = 999, quiet_hours_enabled = false, quiet_hours_start = NULL, quiet_hours_end = NULL,
    social_minutes_used_today = 7 WHERE user_id = other;
  GET DIAGNOSTICS rc = ROW_COUNT;
  EXECUTE 'RESET ROLE';
  SELECT * INTO pol FROM public.account_safety_policies WHERE user_id = other;
  IF rc = 1 AND pol.parent_account_id = n AND pol.daily_social_limit_minutes = 60 AND pol.games_daily_limit_minutes = 30
     AND pol.quiet_hours_enabled AND pol.quiet_hours_start = '22:00' AND pol.quiet_hours_end = '06:00'
     AND pol.social_minutes_used_today = 0 -- since 0019 the legacy counter is server-owned and ignores client writes
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 15-teen-self-bypass'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', n, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  UPDATE public.account_safety_policies SET daily_social_limit_minutes = 90, quiet_hours_enabled = false WHERE user_id = other;
  GET DIAGNOSTICS rc = ROW_COUNT;
  EXECUTE 'RESET ROLE';
  SELECT * INTO pol FROM public.account_safety_policies WHERE user_id = other;
  IF rc = 1 AND pol.daily_social_limit_minutes = 90 AND NOT pol.quiet_hours_enabled
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 15-parent-can-change'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  UPDATE public.account_safety_policies SET daily_social_limit_minutes = 1 WHERE user_id = other;
  GET DIAGNOSTICS rc = ROW_COUNT;
  EXECUTE 'RESET ROLE';
  IF rc = 0 THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 15-stranger-update:' || rc; END IF;
  PERFORM set_config('request.jwt.claims', '{}', true);
  UPDATE public.account_safety_policies SET parent_account_id = NULL WHERE user_id = other;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true);
  UPDATE public.account_safety_policies SET daily_social_limit_minutes = 15 WHERE user_id = other;
  IF (SELECT daily_social_limit_minutes FROM public.account_safety_policies WHERE user_id = other) = 15
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 15-unlinked-self-manage'; END IF;

  -- ===== 0015 launch games =====
  PERFORM set_config('request.jwt.claims', json_build_object('sub', n, 'role', 'authenticated')::text, true);
  FOR c IN SELECT * FROM (VALUES ('checkers'), ('poker'), ('survival_island'), ('boxing')) x(g) LOOP
    st := NULL; BEGIN PERFORM public.create_game(c.g, 'solo', '{}'::jsonb); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
    IF st = '22023' THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 15-retired-' || c.g || ':' || COALESCE(st, 'ran'); END IF;
  END LOOP;
  st := NULL; BEGIN INSERT INTO public.games (game_type, host_user_id, mode, status, current_turn_user_id, game_state)
    VALUES ('dominoes', n, 'solo', 'active', n, '{}'); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  IF st = '22023' THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 15-retired-direct:' || COALESCE(st, 'ran'); END IF;
  FOR c IN SELECT * FROM (VALUES ('pool'), ('knock_hockey'), ('sugar_rush'), ('bingo'), ('connect_four'), ('trivia'), ('tic_tac_toe')) x(g) LOOP
    st := NULL; g := NULL;
    BEGIN SELECT (public.create_game(c.g, 'solo', '{}'::jsonb)).id INTO g; EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
    IF g IS NOT NULL THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 15-active-' || c.g || ':' || COALESCE(st, 'none'); END IF;
  END LOOP;
  UPDATE public.games SET updated_at = now() WHERE id = (SELECT id FROM public.games
    WHERE game_type = 'checkers' AND status = 'active' LIMIT 1); GET DIAGNOSTICS rc = ROW_COUNT;
  IF rc = 1 THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' 15-existing-retired-game-still-updatable'; END IF;

  -- ===== Pro tools and analytics still decide access themselves =====
  FOR c IN SELECT * FROM (VALUES
      ('free', NULL, NULL, NULL, false),
      ('plus', 'plus', 'active', 'paid', false),
      ('pro-refunded', 'pro', 'active', 'refunded', false),
      ('pro-cancelled', 'pro', 'cancelled', 'paid', false),
      ('pro', 'pro', 'active', 'paid', true)
    ) x(label, plan, s, pay, allowed)
  LOOP
    IF c.plan IS NOT NULL THEN
      INSERT INTO public.user_subscriptions (user_id, plan_type, status, payment_status, start_date, end_date)
        VALUES (n, c.plan, c.s, c.pay, t - interval '1 day', t + interval '1 day');
    END IF;
    IF (public.yaj_pro_tools_access()->>'allowed')::boolean = c.allowed
       AND (public.yaj_pro_analytics(30)->>'allowed')::boolean = c.allowed
       AND (public.yaj_pro_applicant_organizer(jn)->>'allowed')::boolean = c.allowed
       AND (c.allowed OR public.yaj_pro_bulk_set_listing_status(ARRAY[gen_random_uuid()], 'deactivate')
            = '{"allowed": false, "reason": "pro_required"}'::jsonb)
    THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' pro-gate-' || c.label; END IF;
    DELETE FROM public.user_subscriptions WHERE user_id = n;
  END LOOP;

  RAISE EXCEPTION 'RELEASE_TEST passed=% failed=% %', ok, bad, log;
END $$;
