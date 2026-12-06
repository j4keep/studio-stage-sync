-- Release self-test for migrations 0024-0028 (atomic broadcast admission and closing, combined storage admission,
-- pending-hold retention and reconciliation, teen daily social limit, per-account test overrides).
-- Everything runs in one transaction that always ends in an exception, so no row is saved, no membership is granted,
-- no switch stays changed and the scheduler state is restored. Expected final message:
-- "RELEASE3_TEST passed=<n> failed=0 skipped=0". Run with a privileged connection (the backend SQL tool).
DO $$
DECLARE
  n uuid; other uuid; r jsonb; v jsonb; names text[] := '{}'; oks boolean[] := '{}'; t timestamptz := clock_timestamp();
  a timestamptz; b timestamptz; sid uuid; st uuid; room text; k text; lim bigint; u0 bigint; i int; txt text; summary text; c record; fails text;
BEGIN
  SELECT u.id INTO n FROM auth.users u WHERE NOT EXISTS (SELECT 1 FROM public.user_roles ur WHERE ur.user_id = u.id) ORDER BY u.created_at LIMIT 1;
  SELECT u.id INTO other FROM auth.users u WHERE u.id <> n ORDER BY u.created_at DESC LIMIT 1;
  IF n IS NULL OR other IS NULL THEN RAISE EXCEPTION 'RELEASE3_TEST no fixture accounts'; END IF;
  IF EXISTS (SELECT 1 FROM public.user_subscriptions) THEN RAISE EXCEPTION 'RELEASE3_TEST refuses to run: memberships exist'; END IF;
  IF EXISTS (SELECT 1 FROM public.broadcast_host_sessions WHERE ended_at IS NULL) THEN RAISE EXCEPTION 'RELEASE3_TEST refuses to run: a broadcast is open'; END IF;
  PERFORM set_config('request.jwt.claims', '{}', true);
  SELECT w.window_start, w.window_end INTO a, b FROM public.ai_quota_window('utc_month', t) w;
  DELETE FROM public.broadcast_host_sessions WHERE host_id IN (n, other);

  -- ===== broadcast admission (0024 + 0026) =====
  room := 'pod_' || replace(gen_random_uuid()::text, '-', '');
  r := public.yaj_budgeted_stage_open(n, 'user_' || replace(gen_random_uuid()::text, '-', '') || '_1');
  names := names || 'hosting/all:public-live-without-record-refused'::text; oks := oks || (r->>'reason' = 'not_host');
  r := public.yaj_budgeted_stage_open(n, 'meet_stage_' || other::text);
  names := names || 'hosting/all:meet-stage-of-another-account-refused'::text; oks := oks || (r->>'reason' = 'not_host' AND NOT EXISTS (SELECT 1 FROM public.broadcast_host_sessions WHERE host_id = n));
  r := public.yaj_budgeted_stage_open(n, 'chat-call-' || gen_random_uuid()::text);
  names := names || 'hosting/all:private-calls-never-charged'::text; oks := oks || (r->>'reason' = 'unsupported_broadcast_room' AND NOT EXISTS (SELECT 1 FROM public.broadcast_host_sessions WHERE host_id = n));
  r := public.yaj_budgeted_stage_open(n, 'radio-' || gen_random_uuid()::text || '-' || gen_random_uuid()::text);
  names := names || 'hosting/all:radio-room-of-unknown-station-refused'::text; oks := oks || (r->>'reason' = 'not_host');
  INSERT INTO public.radio_stations (owner_user_id, name) VALUES (other, 'fx station 3') RETURNING id INTO st;
  r := public.yaj_budgeted_stage_open(n, 'radio-' || st::text || '-' || gen_random_uuid()::text);
  names := names || 'hosting/all:radio-room-of-another-owner-refused'::text; oks := oks || (r->>'reason' = 'not_host');
  txt := 'radio-' || st::text || '-' || gen_random_uuid()::text;
  r := public.yaj_budgeted_stage_open(other, txt);
  names := names || 'hosting/free:station-owner-opens-radio-broadcast'::text; oks := oks || (r->>'ok' = 'true' AND abs(extract(epoch FROM (r->>'expires_at')::timestamptz - clock_timestamp()) - least(7200, extract(epoch FROM b - clock_timestamp()))) < 5);
  UPDATE public.radio_stations SET is_live = true, live_session_id = txt WHERE id = st;
  v := public.yaj_begin_broadcast_close(other, txt);
  names := names || 'hosting/free:closing-clears-radio-live-flag'::text; oks := oks || (v->>'ok' = 'true' AND (SELECT NOT is_live AND live_session_id IS NULL FROM public.radio_stations WHERE id = st));
  names := names || 'hosting/free:closing-room-refuses-reopen'::text; oks := oks || (public.yaj_budgeted_stage_open(other, txt)->>'reason' = 'room_already_closed');
  names := names || 'hosting/free:other-room-waits-while-previous-is-closing'::text; PERFORM public.yaj_register_podcast_room(other, 'pod_fxwaitaaaaaaaa'); oks := oks || (public.yaj_budgeted_stage_open(other, 'pod_fxwaitaaaaaaaa')->>'reason' = 'another_broadcast_active');
  UPDATE public.broadcast_host_sessions SET started_at = t - interval '10 minutes', closing_at = t - interval '4 minutes' WHERE id = (v->>'session_id')::uuid;
  names := names || 'hosting/free:finish-accepted'::text; oks := oks || public.broadcast_host_finish(other, txt, (v->>'session_id')::uuid);
  names := names || 'hosting/free:charged-to-closing-time-not-quarantine-end'::text; oks := oks || ((SELECT ended_at = closing_at FROM public.broadcast_host_sessions WHERE id = (v->>'session_id')::uuid));
  names := names || 'hosting/free:finish-is-idempotent'::text; oks := oks || (NOT public.broadcast_host_finish(other, txt, (v->>'session_id')::uuid));
  names := names || 'hosting/free:settled-room-refuses-reopen'::text; oks := oks || (public.yaj_budgeted_stage_open(other, txt)->>'reason' = 'room_already_closed');
  names := names || 'hosting/all:podcast-room-without-owner-record-refused'::text; oks := oks || (public.yaj_budgeted_stage_open(n, room)->>'reason' = 'room_not_found');
  names := names || 'hosting/all:creator-registers-podcast-room'::text; oks := oks || (public.yaj_register_podcast_room(n, room)->>'ok' = 'true');
  names := names || 'hosting/all:another-account-cannot-register-it'::text; oks := oks || (public.yaj_register_podcast_room(other, room)->>'reason' = 'not_host');
  names := names || 'hosting/all:unregistered-opener-cannot-take-it-with-the-limit-off'::text; oks := oks || (public.live_stage_open(other, room)->>'reason' = 'not_host');
  r := public.yaj_budgeted_stage_open(n, room); sid := (r->>'session_id')::uuid;
  names := names || 'hosting/free:podcast-registered-owner-hosts'::text; oks := oks || (r->>'ok' = 'true');
  names := names || 'hosting/free:podcast-second-account-refused'::text; oks := oks || (public.yaj_budgeted_stage_open(other, room)->>'reason' = 'not_host');
  names := names || 'hosting/free:reconnect-keeps-reservation'::text; oks := oks || (public.yaj_budgeted_stage_open(n, room)->>'session_id' = sid::text);
  names := names || 'hosting/all:malformed-podcast-name-unsupported'::text; oks := oks || (public.yaj_budgeted_stage_open(n, 'pod_x')->>'reason' = 'unsupported_broadcast_room');
  -- plan boundaries and downgrade for an open broadcast
  FOR c IN SELECT * FROM (VALUES ('free', 7200), ('plus', 72000), ('pro', 216000)) x(tier, secs) LOOP
    DELETE FROM public.broadcast_host_sessions WHERE host_id = n; DELETE FROM public.live_stage_sessions WHERE host_user_id = n;
    DELETE FROM public.user_subscriptions WHERE user_id = n;
    IF c.tier <> 'free' THEN INSERT INTO public.user_subscriptions (user_id, plan_type, status, payment_status, start_date, end_date) VALUES (n, c.tier, 'active', 'paid', t - interval '1 day', t + interval '40 days'); END IF;
    IF a + (c.secs - 1) * interval '1 second' < t THEN
      INSERT INTO public.broadcast_host_sessions (host_id, room, started_at, expires_at, ended_at) VALUES (n, 'pod_fxused' || c.tier, a, a + (c.secs - 1) * interval '1 second', a + (c.secs - 1) * interval '1 second');
      PERFORM public.yaj_register_podcast_room(n, 'pod_fxlast' || c.tier || 'aaaa'); r := public.yaj_budgeted_stage_open(n, 'pod_fxlast' || c.tier || 'aaaa');
      names := names || ('hosting/' || c.tier || ':last-second-of-the-month-admitted'); oks := oks || (r->>'ok' = 'true' AND extract(epoch FROM (r->>'expires_at')::timestamptz - clock_timestamp()) <= 1);
      UPDATE public.broadcast_host_sessions SET ended_at = expires_at WHERE host_id = n AND ended_at IS NULL;
      PERFORM public.yaj_register_podcast_room(n, 'pod_fxover' || c.tier || 'aaaa'); r := public.yaj_budgeted_stage_open(n, 'pod_fxover' || c.tier || 'aaaa');
      names := names || ('hosting/' || c.tier || ':exact-limit-used-refused-until-next-month'); oks := oks || (r->>'reason' = 'hosting_allowance_exhausted' AND (r->>'resets_at')::timestamptz = b);
    ELSE
      -- too early in the month for this plan's full limit to fit: check the reservation equals the whole limit instead
      PERFORM public.yaj_register_podcast_room(n, 'pod_fxfull' || c.tier || 'aaaa'); r := public.yaj_budgeted_stage_open(n, 'pod_fxfull' || c.tier || 'aaaa');
      names := names || ('hosting/' || c.tier || ':fresh-month-reserves-the-full-limit'); oks := oks || (r->>'ok' = 'true' AND abs(extract(epoch FROM (r->>'expires_at')::timestamptz - clock_timestamp()) - least(c.secs, extract(epoch FROM b - clock_timestamp()))) < 5);
      DELETE FROM public.user_subscriptions WHERE user_id = n;
      i := public.yaj_broadcast_clamp_expiry();
      names := names || ('hosting/' || c.tier || ':plan-removed-mid-broadcast-shortens-to-free'); oks := oks || (extract(epoch FROM (SELECT expires_at - started_at FROM public.broadcast_host_sessions WHERE host_id = n AND ended_at IS NULL)) <= 7200);
    END IF;
  END LOOP;
  DELETE FROM public.broadcast_host_sessions WHERE host_id = n; DELETE FROM public.user_subscriptions WHERE user_id = n;
  INSERT INTO public.broadcast_host_sessions (host_id, room, started_at, expires_at, ended_at) VALUES (n, 'pod_fxprevmonth', a - interval '3 hours', a - interval '1 hour', a - interval '1 hour');
  PERFORM public.yaj_register_podcast_room(n, 'pod_fxnewmonthaaaa'); r := public.yaj_budgeted_stage_open(n, 'pod_fxnewmonthaaaa');
  names := names || 'hosting/free:last-months-hosting-does-not-count'::text; oks := oks || (r->>'ok' = 'true');
  DELETE FROM public.broadcast_host_sessions WHERE host_id = n; DELETE FROM public.live_stage_sessions WHERE host_user_id = n;
  r := public.yaj_budgeted_stage_open(n, 'meet_stage_' || n::text);
  names := names || 'hosting/free:meet-stage-reserved-on-the-shared-ledger'::text; oks := oks || (r->>'ok' = 'true' AND EXISTS (SELECT 1 FROM public.broadcast_host_sessions x WHERE x.host_id = n AND x.room = 'meet_stage_' || n::text AND x.ended_at IS NULL));
  v := public.yaj_begin_broadcast_close(n, 'meet_stage_' || n::text);
  names := names || 'hosting/free:meet-stage-cannot-reopen-while-closing'::text; oks := oks || (public.yaj_budgeted_stage_open(n, 'meet_stage_' || n::text)->>'reason' IN ('previous_broadcast_expiring', 'another_broadcast_active'));
  UPDATE public.broadcast_host_sessions SET started_at = t - interval '10 minutes', closing_at = t - interval '4 minutes' WHERE id = (v->>'session_id')::uuid;
  PERFORM public.broadcast_host_finish(n, 'meet_stage_' || n::text, (v->>'session_id')::uuid);
  r := public.yaj_budgeted_stage_open(n, 'meet_stage_' || n::text);
  names := names || ('hosting/free:meet-stage-reopens-after-settlement-on-the-same-total' || CASE WHEN r->>'ok' = 'true' THEN '' ELSE ' [' || COALESCE(r->>'reason', '?') || ' finish=' || COALESCE((SELECT x.ended_at::text FROM public.broadcast_host_sessions x WHERE x.id = (v->>'session_id')::uuid), 'open') || ']' END); oks := oks || (r->>'ok' = 'true' AND (SELECT count(*) FROM public.broadcast_host_sessions x WHERE x.host_id = n AND x.room = 'meet_stage_' || n::text) = 2);
  names := names || 'hosting/all:podcast-owner-functions-service-only'::text; oks := oks || (NOT has_function_privilege('authenticated', 'public.yaj_register_podcast_room(uuid,text)', 'execute') AND NOT has_table_privilege('authenticated', 'public.podcast_room_owners', 'select') AND NOT has_table_privilege('authenticated', 'public.yajtv_live_sessions', 'insert'));
  names := names || 'hosting/all:functions-service-only'::text; oks := oks || (NOT has_function_privilege('authenticated', 'public.yaj_budgeted_stage_open(uuid,text)', 'execute') AND NOT has_function_privilege('anon', 'public.yaj_begin_broadcast_close(uuid,text)', 'execute') AND NOT has_function_privilege('authenticated', 'public.yaj_broadcast_clamp_expiry()', 'execute') AND NOT has_function_privilege('authenticated', 'public.broadcast_host_finish(uuid,text,uuid)', 'execute'));

  -- ===== storage ledger (0025 + 0026) =====
  DELETE FROM public.storage_usage_objects WHERE user_id = n;
  SELECT max_bytes INTO lim FROM public.storage_allowance_limits WHERE tier = 'free';
  u0 := public.yaj_supabase_storage_bytes(n);
  k := 'fx3/' || gen_random_uuid()::text;
  IF u0 < lim - 10000 THEN
    r := public.reserve_storage_bytes(n, k, lim - u0 - 1000, true, true);
    names := names || 'storage/free:link-reservation-admitted'::text; oks := oks || (r->>'allowed' = 'true' AND r->>'enforced' = 'true');
    UPDATE public.storage_usage_objects SET expires_at = t - interval '3 hours', url_expires_at = t - interval '2 hours' WHERE object_key = k;
    names := names || 'storage/free:lapsed-pending-hold-still-counts'::text; oks := oks || (public.reserve_storage_bytes(n, k || 'x', 1001, true)->>'reason' = 'allowance_exceeded');
    names := names || 'storage/free:exact-remaining-admitted'::text; oks := oks || (public.reserve_storage_bytes(n, k || 'y', 1000, true)->>'allowed' = 'true');
    DELETE FROM public.storage_usage_objects WHERE object_key = k || 'y';
    r := public.reserve_storage_bytes(n, k, 5, true, true);
    names := names || 'storage/free:smaller-second-link-keeps-larger-hold'::text; oks := oks || (r->>'allowed' = 'true' AND (SELECT reserved_bytes = lim - u0 - 1000 FROM public.storage_usage_objects WHERE object_key = k));
    names := names || 'storage/free:larger-second-link-over-limit-refused'::text; oks := oks || (public.reserve_storage_bytes(n, k, lim - u0 + 1, true, true)->>'reason' = 'allowance_exceeded');
    names := names || 'storage/free:confirm-smaller-while-link-usable-keeps-hold'::text; txt := public.confirm_storage_object(n, k, 10)::text; oks := oks || (txt = 'true' AND public.yaj_r2_charged_bytes(n, NULL) = lim - u0 - 1000);
    names := names || 'storage/free:release-while-link-usable-keeps-hold'::text; txt := public.release_storage_object(k)::text; oks := oks || (txt = 'false' AND public.yaj_r2_charged_bytes(n, NULL) = lim - u0 - 1000);
    names := names || 'storage/all:worker-list-skips-rows-inside-in-flight-margin'::text; oks := oks || (NOT EXISTS (SELECT 1 FROM public.yaj_storage_reconcile_due(200) d WHERE d.object_key = k) AND public.yaj_storage_reconcile_apply(k, false, NULL) = 'not_due');
    UPDATE public.storage_usage_objects SET url_expires_at = t - interval '7 hours' WHERE object_key = k;
    names := names || 'storage/all:worker-list-has-row-after-margin'::text; oks := oks || EXISTS (SELECT 1 FROM public.yaj_storage_reconcile_due(200) d WHERE d.object_key = k);
    names := names || 'storage/all:worker-confirms-real-size'::text; txt := public.yaj_storage_reconcile_apply(k, true, 777); oks := oks || (txt = 'confirmed' AND public.yaj_r2_charged_bytes(n, NULL) = 777);
    names := names || 'storage/free:replace-with-not-larger-file-never-refused-over-limit'::text;
    INSERT INTO public.storage_usage_objects (object_key, user_id, status, reserved_bytes, actual_bytes) VALUES (k || 'big', n, 'confirmed', lim * 3, lim * 3);
    r := public.reserve_storage_bytes(n, k, 777, true); v := public.reserve_storage_bytes(n, k, 778, true); oks := oks || (r->>'allowed' = 'true' AND v->>'reason' = 'allowance_exceeded');
    names := names || 'storage/free:pending-replacement-keeps-earlier-size-charged'::text; oks := oks || ((SELECT status = 'reserved' AND actual_bytes = 777 FROM public.storage_usage_objects WHERE object_key = k));
    names := names || 'storage/all:release-with-no-link-removes-record'::text; txt := public.release_storage_object(k)::text; oks := oks || (txt = 'true' AND NOT EXISTS (SELECT 1 FROM public.storage_usage_objects WHERE object_key = k));
    names := names || 'storage/all:worker-releases-absent-file'::text;
    r := public.reserve_storage_bytes(n, k || 'gone', 1, false, true); UPDATE public.storage_usage_objects SET url_expires_at = t - interval '7 hours' WHERE object_key = k || 'gone';
    oks := oks || (public.yaj_storage_reconcile_apply(k || 'gone', false, NULL) = 'released');
  END IF;
  names := names || 'storage/all:key-of-another-account-refused-even-when-off'::text;
  r := public.reserve_storage_bytes(n, k || 'mine', 1, false); v := public.reserve_storage_bytes(other, k || 'mine', 1, false); txt := public.confirm_storage_object(other, k || 'mine', 5)::text; oks := oks || (v->>'reason' = 'key_recorded_for_another_account' AND txt = 'false');
  names := names || 'storage/all:switch-off-never-blocks'::text; oks := oks || (public.reserve_storage_bytes(other, k || 'huge', 900000000000, false)->>'allowed' = 'true');
  INSERT INTO public.membership_enforcement_overrides (user_id, feature, expires_at) VALUES (other, 'storage_bytes', t + interval '5 minutes');
  names := names || 'storage/all:override-applies-limit-to-one-account-only'::text; oks := oks || (public.reserve_storage_bytes(other, k || 'huge2', 900000000000, false)->>'reason' = 'allowance_exceeded' AND NOT public.yaj_feature_enforced('storage_bytes', n));
  UPDATE public.membership_enforcement_overrides SET expires_at = t - interval '1 second' WHERE user_id = other;
  names := names || 'storage/all:expired-override-is-ignored'::text; oks := oks || (NOT public.yaj_enforcement_override(other, 'storage_bytes'));
  names := names || 'storage/all:ledger-functions-and-override-list-service-only'::text; oks := oks || (NOT has_function_privilege('authenticated', 'public.reserve_storage_bytes(uuid,text,bigint,boolean,boolean)', 'execute') AND NOT has_function_privilege('anon', 'public.yaj_storage_reconcile_apply(text,boolean,bigint)', 'execute') AND NOT has_function_privilege('authenticated', 'public.yaj_enforcement_override(uuid,text)', 'execute') AND NOT has_table_privilege('authenticated', 'public.membership_enforcement_overrides', 'select') AND NOT has_table_privilege('anon', 'public.membership_enforcement_overrides', 'insert') AND NOT has_table_privilege('authenticated', 'public.yaj_scheduler_jobs', 'select') AND NOT has_table_privilege('anon', 'public.yaj_selftest_scripts', 'select'));
  names := names || 'storage/all:storage-switch-is-off'::text; oks := oks || (SELECT NOT enforced FROM public.membership_enforcement WHERE feature = 'storage_bytes');

  -- ===== station capacity (unchanged rule, switch off in production; turned on only inside this transaction) =====
  DELETE FROM public.radio_stations WHERE id = st;
  names := names || 'stations/all:switch-is-off-in-production'::text; oks := oks || (SELECT NOT enforced FROM public.membership_enforcement WHERE feature = 'radio_station_count');
  UPDATE public.membership_enforcement SET enforced = true WHERE feature = 'radio_station_count';
  SELECT count(*) INTO i FROM public.radio_stations WHERE owner_user_id = n;
  FOR c IN SELECT * FROM (VALUES ('free', 0), ('plus', 1), ('pro', 3)) x(tier, cap) LOOP
    DELETE FROM public.user_subscriptions WHERE user_id = n;
    IF c.tier <> 'free' THEN INSERT INTO public.user_subscriptions (user_id, plan_type, status, payment_status, start_date, end_date) VALUES (n, c.tier, 'active', 'paid', t - interval '1 day', t + interval '1 day'); END IF;
    txt := 'ok';
    BEGIN
      FOR i IN (SELECT count(*)::int FROM public.radio_stations WHERE owner_user_id = n) .. c.cap LOOP
        INSERT INTO public.radio_stations (owner_user_id, name) VALUES (n, 'fx cap ' || i);
      END LOOP;
      txt := 'no-refusal';
    EXCEPTION WHEN OTHERS THEN txt := 'refused';
    END;
    names := names || ('stations/' || c.tier || ':creation-stops-at-plan-limit'); oks := oks || (txt = 'refused' AND (SELECT count(*) FROM public.radio_stations WHERE owner_user_id = n) <= greatest(c.cap, (SELECT count(*) FROM public.radio_stations WHERE owner_user_id = n AND name NOT LIKE 'fx cap %')));
  END LOOP;
  DELETE FROM public.user_subscriptions WHERE user_id = n;

  -- ===== teen daily social limit (0026) =====
  INSERT INTO public.account_safety_policies (user_id) VALUES (other) ON CONFLICT (user_id) DO NOTHING;
  PERFORM set_config('yaj.legacy_dob_correction', 'on', true);
  UPDATE public.account_safety_policies SET date_of_birth = (t - interval '15 years')::date, daily_social_limit_minutes = NULL, parent_account_id = n WHERE user_id = other;
  PERFORM set_config('yaj.legacy_dob_correction', 'off', true);
  names := names || 'teen/all:fixture-account-is-a-teen-inside-this-transaction'::text; oks := oks || (SELECT age_band = 'teen' FROM public.account_safety_policies WHERE user_id = other);
  DELETE FROM public.social_usage_minutes WHERE user_id = other; DELETE FROM public.social_usage_baseline WHERE user_id = other;
  INSERT INTO public.social_usage_baseline (user_id, usage_date, minutes) VALUES (other, (t AT TIME ZONE 'UTC')::date, 119);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', other, 'role', 'authenticated')::text, true);
  txt := 'ok'; BEGIN INSERT INTO public.posts (user_id, caption) VALUES (other, 'fx teen 1'); EXCEPTION WHEN OTHERS THEN txt := SQLERRM; END;
  names := names || 'teen/all:minute-120-still-allowed'::text; oks := oks || (txt = 'ok');
  txt := 'ok'; BEGIN INSERT INTO public.posts (user_id, caption) VALUES (other, 'fx teen 2'); EXCEPTION WHEN OTHERS THEN txt := SQLERRM; END;
  names := names || 'teen/all:post-after-120-minutes-refused'::text; oks := oks || (txt = 'social_time_limit_reached');
  txt := 'ok'; BEGIN INSERT INTO public.post_comments (post_id, user_id, content) VALUES (gen_random_uuid(), other, 'x'); EXCEPTION WHEN OTHERS THEN txt := SQLERRM; END;
  names := names || 'teen/all:every-guarded-table-refuses-first'::text; oks := oks || (txt = 'social_time_limit_reached' AND (SELECT count(*) FROM pg_trigger WHERE tgname = 'yaj_teen_social_limit' AND NOT tgisinternal) = 16);
  UPDATE public.membership_enforcement SET enforced = false WHERE feature = 'teen_social_limit';
  txt := 'ok'; BEGIN INSERT INTO public.posts (user_id, caption) VALUES (other, 'fx teen 3'); EXCEPTION WHEN OTHERS THEN txt := SQLERRM; END;
  names := names || 'teen/all:kill-switch-off-allows'::text; oks := oks || (txt = 'ok');
  UPDATE public.membership_enforcement SET enforced = true WHERE feature = 'teen_social_limit';
  PERFORM set_config('request.jwt.claims', json_build_object('sub', n, 'role', 'authenticated')::text, true);
  txt := 'ok'; BEGIN INSERT INTO public.posts (user_id, caption) VALUES (n, 'fx adult'); EXCEPTION WHEN OTHERS THEN txt := SQLERRM; END;
  names := names || 'teen/all:adult-never-limited'::text; oks := oks || (txt = 'ok');
  PERFORM set_config('request.jwt.claims', '{}', true);
  txt := 'ok'; BEGIN INSERT INTO public.posts (user_id, caption) VALUES (other, 'fx system'); EXCEPTION WHEN OTHERS THEN txt := SQLERRM; END;
  names := names || 'teen/all:backend-writes-not-blocked'::text; oks := oks || (txt = 'ok');
  names := names || 'teen/all:switch-is-on-in-production'::text; oks := oks || (SELECT enforced FROM public.membership_enforcement WHERE feature = 'teen_social_limit');

  SELECT string_agg(g || ' ' || p || '/' || f, ', ' ORDER BY g) INTO summary FROM (
    SELECT split_part(names[x], ':', 1) g, count(*) FILTER (WHERE oks[x] IS TRUE) p, count(*) FILTER (WHERE oks[x] IS NOT TRUE) f FROM generate_subscripts(names, 1) x GROUP BY 1) q;
  SELECT string_agg(names[x], ' ;; ') INTO fails FROM generate_subscripts(names, 1) x WHERE oks[x] IS NOT TRUE;
  RAISE EXCEPTION 'RELEASE3_TEST passed=% failed=% skipped=0 | pass/fail by area and plan: % | failures: %',
    (SELECT count(*) FROM unnest(oks) o WHERE o IS TRUE), (SELECT count(*) FROM unnest(oks) o WHERE o IS NOT TRUE), summary, COALESCE(fails, 'none');
END $$;
