-- Self-test for the Pro seller & employer tools (migration 0012). Everything
-- runs in one transaction that always ends in an exception, so no row is ever
-- saved. Expected final message: "PRO_TOOLS_TEST passed=<n> failed=0 ...".
-- Run with a privileged connection (the backend SQL tool); the sandbox role cannot call these functions.
DO $$
DECLARE
  n uuid; other uuid; adm uuid;
  l1 uuid; l2 uuid; l3 uuid; l4 uuid; l5 uuid; o1 uuid;
  jn uuid; jo uuid; an uuid; ao uuid;
  r jsonb; ok int := 0; bad int := 0; log text := '';
  t timestamptz := now();
  c record; st text; hit boolean;
BEGIN
  SELECT ur.user_id INTO adm FROM public.user_roles ur WHERE ur.role = 'admin' LIMIT 1;
  SELECT u.id INTO n FROM public.users u
    WHERE NOT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = u.id) ORDER BY u.created_at LIMIT 1;
  SELECT u.id INTO other FROM public.users u
    WHERE u.id <> n AND NOT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = u.id) ORDER BY u.created_at DESC LIMIT 1;
  IF n IS NULL OR other IS NULL OR adm IS NULL THEN RAISE EXCEPTION 'PRO_TOOLS_TEST no fixture accounts'; END IF;
  IF EXISTS (SELECT 1 FROM public.user_subscriptions) THEN RAISE EXCEPTION 'PRO_TOOLS_TEST refuses to run: memberships exist'; END IF;

  -- Fixture rows (cancelled with everything else at the end).
  INSERT INTO public.marketplace_listings (seller_id, listing_type, title, description, category, status, quantity, price)
    VALUES (n, 'item', 'fx1', 'fixture', 'other', 'active', 1, 10) RETURNING id INTO l1;
  INSERT INTO public.marketplace_listings (seller_id, listing_type, title, description, category, status, quantity, price)
    VALUES (n, 'item', 'fx2', 'fixture', 'other', 'active', 1, 10) RETURNING id INTO l2;
  INSERT INTO public.marketplace_listings (seller_id, listing_type, title, description, category, status, quantity, price)
    VALUES (n, 'item', 'fx3', 'fixture', 'other', 'draft', 1, 10) RETURNING id INTO l3;
  INSERT INTO public.marketplace_listings (seller_id, listing_type, title, description, category, status, quantity, price)
    VALUES (n, 'item', 'fx4', 'fixture', 'other', 'sold', 1, 10) RETURNING id INTO l4;
  INSERT INTO public.marketplace_listings (seller_id, listing_type, title, description, category, status, quantity, price)
    VALUES (n, 'item', 'fx5', 'fixture', 'other', 'draft', 0, 10) RETURNING id INTO l5;
  INSERT INTO public.marketplace_listings (seller_id, listing_type, title, description, category, status, quantity, price)
    VALUES (other, 'item', 'fxo', 'fixture', 'other', 'active', 1, 10) RETURNING id INTO o1;
  INSERT INTO public.job_listings (employer_id, title, description, category, employment_type, status)
    VALUES (n, 'fx job n', 'fixture', 'other', 'full_time', 'open') RETURNING id INTO jn;
  INSERT INTO public.job_listings (employer_id, title, description, category, employment_type, status)
    VALUES (other, 'fx job o', 'fixture', 'other', 'full_time', 'open') RETURNING id INTO jo;
  INSERT INTO public.job_applications (job_id, applicant_id, status) VALUES (jn, other, 'applied') RETURNING id INTO an;
  INSERT INTO public.job_applications (job_id, applicant_id, status) VALUES (jo, n, 'applied') RETURNING id INTO ao;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', n, 'role', 'authenticated')::text, true);

  -- 1..4 free account: every Pro tool answers pro_required and changes nothing
  IF public.yaj_pro_tools_access() = '{"allowed": false, "reason": "pro_required"}'::jsonb THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' free-access'; END IF;
  r := public.yaj_pro_bulk_set_listing_status(ARRAY[l1, l2], 'deactivate');
  IF r = '{"allowed": false, "reason": "pro_required"}'::jsonb
     AND (SELECT count(*) FROM public.marketplace_listings WHERE id IN (l1, l2) AND status = 'active') = 2
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' free-bulk:' || r::text; END IF;
  r := public.yaj_pro_set_applicant_organizer(an, true, 'x');
  IF r = '{"allowed": false, "reason": "pro_required"}'::jsonb AND NOT EXISTS (SELECT 1 FROM public.job_applicant_notes)
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' free-set:' || r::text; END IF;
  IF public.yaj_pro_applicant_organizer(jn) = '{"allowed": false, "reason": "pro_required"}'::jsonb THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' free-get'; END IF;

  -- 5..10 plans that must not unlock the tools
  FOR c IN SELECT * FROM (VALUES
      ('plus-active', 'plus', 'active', 'paid', t - interval '1 day', t + interval '1 day'),
      ('pro-expired', 'pro', 'active', 'paid', t - interval '40 days', t - interval '1 second'),
      ('pro-unpaid', 'pro', 'active', 'unpaid', t - interval '1 day', t + interval '1 day'),
      ('pro-cancelled', 'pro', 'cancelled', 'paid', t - interval '1 day', t + interval '1 day'),
      ('pro-future', 'pro', 'active', 'paid', t + interval '1 hour', t + interval '30 days'),
      ('pro-other-account', 'pro', 'active', 'paid', t - interval '1 day', t + interval '1 day')
    ) v(label, plan, st, pay, s, e)
  LOOP
    INSERT INTO public.user_subscriptions (user_id, plan_type, status, payment_status, start_date, end_date)
      VALUES (CASE WHEN c.label = 'pro-other-account' THEN other ELSE n END, c.plan, c.st, c.pay, c.s, c.e);
    IF public.yaj_pro_bulk_set_listing_status(ARRAY[l1], 'deactivate') = '{"allowed": false, "reason": "pro_required"}'::jsonb
       AND public.yaj_pro_set_applicant_organizer(an, true, 'x') = '{"allowed": false, "reason": "pro_required"}'::jsonb
       AND (SELECT status FROM public.marketplace_listings WHERE id = l1) = 'active'
       AND NOT EXISTS (SELECT 1 FROM public.job_applicant_notes)
    THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' ' || c.label; END IF;
    DELETE FROM public.user_subscriptions WHERE user_id IN (n, other);
  END LOOP;

  -- Active paid Pro from here on.
  INSERT INTO public.user_subscriptions (user_id, plan_type, status, payment_status, start_date, end_date)
    VALUES (n, 'pro', 'active', 'paid', t - interval '1 day', t + interval '1 day');

  -- 11 bulk deactivate own listings (duplicates collapse)
  r := public.yaj_pro_bulk_set_listing_status(ARRAY[l1, l2, l1], 'deactivate');
  IF (r->>'allowed')::boolean AND r->>'access' = 'pro' AND (r->>'updated')::int = 2
     AND (SELECT count(*) FROM public.marketplace_listings WHERE id IN (l1, l2) AND status = 'draft') = 2
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' pro-deactivate:' || r::text; END IF;
  -- 12 bulk activate
  r := public.yaj_pro_bulk_set_listing_status(ARRAY[l1, l3], 'activate');
  IF (r->>'updated')::int = 2 AND (SELECT count(*) FROM public.marketplace_listings WHERE id IN (l1, l3) AND status = 'active') = 2
     AND (SELECT status FROM public.marketplace_listings WHERE id = l2) = 'draft'
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' pro-activate:' || r::text; END IF;

  -- 13 mixed-owner batch is refused as a whole
  st := NULL;
  BEGIN PERFORM public.yaj_pro_bulk_set_listing_status(ARRAY[l1, o1], 'deactivate');
  EXCEPTION WHEN OTHERS THEN st := SQLSTATE || ':' || SQLERRM; END;
  IF st = '42501:not_your_listing' AND (SELECT count(*) FROM public.marketplace_listings WHERE id IN (l1, o1) AND status = 'active') = 2
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' mixed-owner:' || COALESCE(st, 'no error'); END IF;
  -- 14 a listing that does not exist is refused the same way
  st := NULL;
  BEGIN PERFORM public.yaj_pro_bulk_set_listing_status(ARRAY[l1, gen_random_uuid()], 'deactivate');
  EXCEPTION WHEN OTHERS THEN st := SQLSTATE || ':' || SQLERRM; END;
  IF st = '42501:not_your_listing' AND (SELECT status FROM public.marketplace_listings WHERE id = l1) = 'active'
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' missing:' || COALESCE(st, 'no error'); END IF;
  -- 15 sold listing in the batch: whole batch refused
  st := NULL;
  BEGIN PERFORM public.yaj_pro_bulk_set_listing_status(ARRAY[l1, l4], 'deactivate');
  EXCEPTION WHEN OTHERS THEN st := SQLSTATE || ':' || SQLERRM; END;
  IF st = '22023:not_eligible' AND (SELECT status FROM public.marketplace_listings WHERE id = l1) = 'active'
     AND (SELECT status FROM public.marketplace_listings WHERE id = l4) = 'sold'
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' sold:' || COALESCE(st, 'no error'); END IF;
  -- 16 draft with no stock cannot be published in bulk
  st := NULL;
  BEGIN PERFORM public.yaj_pro_bulk_set_listing_status(ARRAY[l2, l5], 'activate');
  EXCEPTION WHEN OTHERS THEN st := SQLSTATE || ':' || SQLERRM; END;
  IF st = '22023:not_eligible' AND (SELECT count(*) FROM public.marketplace_listings WHERE id IN (l2, l5) AND status = 'draft') = 2
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' no-stock:' || COALESCE(st, 'no error'); END IF;
  -- 17 malformed input
  hit := true;
  FOR c IN SELECT * FROM (VALUES (1), (2), (3), (4), (5)) v(k) LOOP
    st := NULL;
    BEGIN
      IF c.k = 1 THEN PERFORM public.yaj_pro_bulk_set_listing_status(ARRAY[l1], 'delete');
      ELSIF c.k = 2 THEN PERFORM public.yaj_pro_bulk_set_listing_status(ARRAY[]::uuid[], 'activate');
      ELSIF c.k = 3 THEN PERFORM public.yaj_pro_bulk_set_listing_status(ARRAY[l1, NULL]::uuid[], 'deactivate');
      ELSIF c.k = 4 THEN PERFORM public.yaj_pro_bulk_set_listing_status(NULL, 'deactivate');
      ELSE PERFORM public.yaj_pro_bulk_set_listing_status((SELECT array_agg(gen_random_uuid()) FROM generate_series(1, 101)), 'deactivate');
      END IF;
    EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
    IF st IS DISTINCT FROM '22023' THEN hit := false; log := log || ' malformed-' || c.k || ':' || COALESCE(st, 'no error'); END IF;
  END LOOP;
  IF hit AND (SELECT status FROM public.marketplace_listings WHERE id = l1) = 'active' THEN ok := ok + 1; ELSE bad := bad + 1; END IF;

  -- 18 shortlist + note on own applicant, read back
  r := public.yaj_pro_set_applicant_organizer(an, true, '  call back Monday  ');
  IF (r->>'allowed')::boolean AND r->>'note' = 'call back Monday'
     AND public.yaj_pro_applicant_organizer(jn)->'items' @> jsonb_build_array(jsonb_build_object('application_id', an, 'shortlisted', true, 'note', 'call back Monday'))
     AND (SELECT status FROM public.job_applications WHERE id = an) = 'applied'
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' organizer-set:' || r::text; END IF;
  -- 19 another employer's applicant and job are refused
  st := NULL;
  BEGIN PERFORM public.yaj_pro_set_applicant_organizer(ao, true, 'x');
  EXCEPTION WHEN OTHERS THEN st := SQLSTATE || ':' || SQLERRM; END;
  IF st = '42501:not_your_applicant' AND NOT EXISTS (SELECT 1 FROM public.job_applicant_notes WHERE application_id = ao)
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' cross-applicant:' || COALESCE(st, 'no error'); END IF;
  st := NULL;
  BEGIN PERFORM public.yaj_pro_applicant_organizer(jo);
  EXCEPTION WHEN OTHERS THEN st := SQLSTATE || ':' || SQLERRM; END;
  IF st = '42501:not_your_job' THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' cross-job:' || COALESCE(st, 'no error'); END IF;
  -- 21 over-long note / missing flag
  hit := true;
  st := NULL;
  BEGIN PERFORM public.yaj_pro_set_applicant_organizer(an, true, repeat('a', 2001)); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  IF st IS DISTINCT FROM '22023' THEN hit := false; END IF;
  st := NULL;
  BEGIN PERFORM public.yaj_pro_set_applicant_organizer(an, NULL, 'x'); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  IF st IS DISTINCT FROM '22023' THEN hit := false; END IF;
  IF hit AND (SELECT note FROM public.job_applicant_notes WHERE application_id = an) = 'call back Monday'
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' bad-note'; END IF;

  -- 22 the applicant (also Pro) cannot read what the employer wrote about them
  INSERT INTO public.user_subscriptions (user_id, plan_type, status, payment_status, start_date, end_date)
    VALUES (other, 'pro', 'active', 'paid', t - interval '1 day', t + interval '1 day');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true);
  st := NULL;
  BEGIN PERFORM public.yaj_pro_applicant_organizer(jn); EXCEPTION WHEN OTHERS THEN st := SQLSTATE || ':' || SQLERRM; END;
  IF st = '42501:not_your_job' AND public.yaj_pro_applicant_organizer(jo)->'items' = '[]'::jsonb
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' applicant-read:' || COALESCE(st, 'no error'); END IF;
  -- 23 and cannot bulk-change the first seller's listings
  st := NULL;
  BEGIN PERFORM public.yaj_pro_bulk_set_listing_status(ARRAY[l1], 'deactivate'); EXCEPTION WHEN OTHERS THEN st := SQLSTATE || ':' || SQLERRM; END;
  IF st = '42501:not_your_listing' AND (SELECT status FROM public.marketplace_listings WHERE id = l1) = 'active'
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' cross-seller:' || COALESCE(st, 'no error'); END IF;
  DELETE FROM public.user_subscriptions WHERE user_id = other;

  -- 24 admin preview is limited to the admin's own records
  PERFORM set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
  st := NULL;
  BEGIN PERFORM public.yaj_pro_bulk_set_listing_status(ARRAY[l1], 'deactivate'); EXCEPTION WHEN OTHERS THEN st := SQLSTATE || ':' || SQLERRM; END;
  IF public.yaj_pro_tools_access()->>'access' = 'admin_preview' AND st = '42501:not_your_listing'
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' admin:' || COALESCE(st, 'no error'); END IF;
  st := NULL;
  BEGIN PERFORM public.yaj_pro_set_applicant_organizer(an, false, ''); EXCEPTION WHEN OTHERS THEN st := SQLSTATE || ':' || SQLERRM; END;
  IF st = '42501:not_your_applicant' AND EXISTS (SELECT 1 FROM public.job_applicant_notes WHERE application_id = an)
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' admin-notes:' || COALESCE(st, 'no error'); END IF;

  -- 26 clearing both removes the record; 27 after Pro ends nothing is readable
  PERFORM set_config('request.jwt.claims', json_build_object('sub', n, 'role', 'authenticated')::text, true);
  PERFORM public.yaj_pro_set_applicant_organizer(an, false, '   ');
  IF NOT EXISTS (SELECT 1 FROM public.job_applicant_notes WHERE application_id = an) THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' clear'; END IF;
  PERFORM public.yaj_pro_set_applicant_organizer(an, true, 'kept');
  UPDATE public.user_subscriptions SET end_date = t - interval '1 second' WHERE user_id = n;
  IF public.yaj_pro_applicant_organizer(jn) = '{"allowed": false, "reason": "pro_required"}'::jsonb THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' expired-read'; END IF;
  DELETE FROM public.user_subscriptions WHERE user_id = n;

  -- 28 signed-out caller
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  st := NULL;
  BEGIN PERFORM public.yaj_pro_bulk_set_listing_status(ARRAY[l1], 'deactivate'); EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  IF st = '28000' THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' anon:' || COALESCE(st, 'no error'); END IF;

  -- 29 privileges
  IF NOT has_function_privilege('anon', 'public.yaj_pro_bulk_set_listing_status(uuid[], text)', 'EXECUTE')
     AND NOT has_function_privilege('anon', 'public.yaj_pro_set_applicant_organizer(uuid, boolean, text)', 'EXECUTE')
     AND NOT has_function_privilege('anon', 'public.yaj_pro_applicant_organizer(uuid)', 'EXECUTE')
     AND NOT has_function_privilege('anon', 'public.yaj_pro_tools_access()', 'EXECUTE')
     AND has_function_privilege('authenticated', 'public.yaj_pro_bulk_set_listing_status(uuid[], text)', 'EXECUTE')
     AND NOT has_table_privilege('anon', 'public.job_applicant_notes', 'SELECT')
     AND NOT has_table_privilege('authenticated', 'public.job_applicant_notes', 'SELECT')
     AND NOT has_table_privilege('authenticated', 'public.job_applicant_notes', 'INSERT')
     AND (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.job_applicant_notes'::regclass)
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' privileges'; END IF;

  -- 30..31 a free seller can still publish or draft their own listing one at a time (and not anyone else's)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', n, 'role', 'authenticated')::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';
  UPDATE public.marketplace_listings SET status = 'draft' WHERE id = l1;
  UPDATE public.marketplace_listings SET status = 'active' WHERE id = l2;
  UPDATE public.marketplace_listings SET status = 'draft' WHERE id = o1;
  st := NULL;
  BEGIN PERFORM 1 FROM public.job_applicant_notes; EXCEPTION WHEN OTHERS THEN st := SQLSTATE; END;
  EXECUTE 'RESET ROLE';
  IF (SELECT status FROM public.marketplace_listings WHERE id = l1) = 'draft'
     AND (SELECT status FROM public.marketplace_listings WHERE id = l2) = 'active'
     AND (SELECT status FROM public.marketplace_listings WHERE id = o1) = 'active'
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' free-flows'; END IF;
  IF st = '42501' THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' direct-table:' || COALESCE(st, 'readable'); END IF;

  RAISE EXCEPTION 'PRO_TOOLS_TEST passed=% failed=% %', ok, bad, log;
END $$;
