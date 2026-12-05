-- Entitlement self-test for public.yaj_pro_analytics. Everything runs in one
-- transaction that always ends in an exception, so no row is ever saved.
-- Expected final message: "PRO_ANALYTICS_TEST passed=<n> failed=0 ...".
DO $$
DECLARE
  n uuid; other uuid; adm uuid;
  r jsonb; ok int := 0; bad int := 0; log text := '';
  t timestamptz := now();
  c record;
BEGIN
  SELECT ur.user_id INTO adm FROM public.user_roles ur WHERE ur.role = 'admin' LIMIT 1;
  SELECT p.user_id INTO n FROM public.posts p
    WHERE NOT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = p.user_id)
    GROUP BY p.user_id ORDER BY count(*) DESC LIMIT 1;
  SELECT u.id INTO other FROM auth.users u
    WHERE u.id <> n AND NOT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = u.id) LIMIT 1;
  IF n IS NULL OR other IS NULL THEN RAISE EXCEPTION 'PRO_ANALYTICS_TEST no fixture accounts'; END IF;
  IF EXISTS (SELECT 1 FROM public.user_subscriptions) THEN RAISE EXCEPTION 'PRO_ANALYTICS_TEST refuses to run: memberships exist'; END IF;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', n, 'role', 'authenticated')::text, true);

  -- 1 free account
  r := public.yaj_pro_analytics(30);
  IF r = '{"allowed": false, "reason": "pro_required"}'::jsonb THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' free:' || r::text; END IF;

  -- 2..7 plans that must not unlock analytics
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
    r := public.yaj_pro_analytics(30);
    IF r = '{"allowed": false, "reason": "pro_required"}'::jsonb THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' ' || c.label || ':' || left(r::text, 80); END IF;
    DELETE FROM public.user_subscriptions WHERE user_id IN (n, other);
  END LOOP;

  -- 8 active paid Pro is allowed and sees only its own numbers
  INSERT INTO public.user_subscriptions (user_id, plan_type, status, payment_status, start_date, end_date)
    VALUES (n, 'pro', 'active', 'paid', t - interval '1 day', t + interval '1 day');
  r := public.yaj_pro_analytics(90);
  IF (r->>'allowed')::boolean AND r->>'access' = 'pro'
     AND (r#>>'{audience,followers_total}')::bigint = (SELECT count(*) FROM public.follows WHERE following_id = n)
     AND (r#>>'{feed,posts_total}')::bigint = (SELECT count(*) FROM public.posts WHERE user_id = n)
     AND (r#>>'{feed,post_views_all_time}')::bigint = (SELECT COALESCE(sum(views), 0) FROM public.posts WHERE user_id = n)
     AND (r#>>'{marketplace,listings_active}')::bigint = (SELECT count(*) FROM public.marketplace_listings WHERE seller_id = n AND status = 'active' AND deleted_at IS NULL)
     AND (r#>>'{local_help,ratings_all_time}')::bigint = (SELECT count(*) FROM public.user_ratings WHERE ratee_id = n)
     AND jsonb_array_length(r->'daily') = 90
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(r->'top_posts') tp
                     JOIN public.posts p ON p.id = (tp->>'post_id')::uuid WHERE p.user_id <> n)
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' pro:' || left(r::text, 200); END IF;

  -- 9 another signed-in account gets nothing from that Pro membership
  PERFORM set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true);
  r := public.yaj_pro_analytics(30);
  IF r = '{"allowed": false, "reason": "pro_required"}'::jsonb THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' cross:' || left(r::text, 80); END IF;
  DELETE FROM public.user_subscriptions WHERE user_id IN (n, other);

  -- 10 admin preview, own numbers only
  IF adm IS NOT NULL THEN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
    r := public.yaj_pro_analytics(7);
    IF r->>'access' = 'admin_preview'
       AND (r#>>'{feed,posts_total}')::bigint = (SELECT count(*) FROM public.posts WHERE user_id = adm)
    THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' admin:' || left(r::text, 120); END IF;
  END IF;

  -- 11 signed out
  PERFORM set_config('request.jwt.claims', '', true);
  BEGIN
    r := public.yaj_pro_analytics(30); bad := bad + 1; log := log || ' anon-allowed';
  EXCEPTION WHEN sqlstate '28000' THEN ok := ok + 1; END;

  -- 12 unsupported range
  PERFORM set_config('request.jwt.claims', json_build_object('sub', n, 'role', 'authenticated')::text, true);
  BEGIN
    r := public.yaj_pro_analytics(365); bad := bad + 1; log := log || ' range-allowed';
  EXCEPTION WHEN sqlstate '22023' THEN ok := ok + 1; END;

  -- 13 privileges
  IF NOT has_function_privilege('anon', 'public.yaj_pro_analytics(integer)', 'EXECUTE')
     AND has_function_privilege('authenticated', 'public.yaj_pro_analytics(integer)', 'EXECUTE')
     AND NOT has_function_privilege('authenticated', 'public.yaj_pro_analytics_report(uuid,integer,timestamptz)', 'EXECUTE')
     AND NOT has_function_privilege('anon', 'public.yaj_pro_analytics_report(uuid,integer,timestamptz)', 'EXECUTE')
     AND NOT has_function_privilege('authenticated', 'public.yaj_pro_analytics_access(uuid,timestamptz)', 'EXECUTE')
     AND NOT has_function_privilege('anon', 'public.yaj_pro_analytics_access(uuid,timestamptz)', 'EXECUTE')
  THEN ok := ok + 1; ELSE bad := bad + 1; log := log || ' privileges'; END IF;

  RAISE EXCEPTION 'PRO_ANALYTICS_TEST passed=% failed=% %', ok, bad, log;
END $$;
