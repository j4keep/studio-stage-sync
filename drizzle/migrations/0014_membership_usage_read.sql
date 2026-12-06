-- Read-only account-specific usage. No caller-supplied account or tier.
CREATE OR REPLACE FUNCTION public.yaj_my_membership_usage()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path='' AS $$
DECLARE
  u uuid := auth.uid();
  at_time timestamptz := statement_timestamp();
  tier_name text;
  items jsonb;
BEGIN
  IF u IS NULL THEN RAISE EXCEPTION 'sign_in_required' USING ERRCODE='28000'; END IF;
  tier_name := public.ai_quota_user_tier(u, at_time);
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'feature', l.feature, 'limit', l.max_requests, 'used', c.used,
    'remaining', greatest(l.max_requests-c.used,0), 'resets_at', w.window_end
  ) ORDER BY l.feature), '[]'::jsonb) INTO items
  FROM public.ai_quota_limits l
  CROSS JOIN LATERAL public.ai_quota_window(l.window_kind,at_time) w
  CROSS JOIN LATERAL (SELECT count(*) AS used FROM public.ai_usage_events e
    WHERE e.user_id=u AND e.feature=l.feature AND e.created_at>=w.window_start AND e.created_at<w.window_end) c
  WHERE l.tier=tier_name;
  RETURN jsonb_build_object('tier',tier_name,'as_of',at_time,'requests',items);
END $$;
REVOKE ALL ON FUNCTION public.yaj_my_membership_usage() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.yaj_my_membership_usage() TO authenticated;
