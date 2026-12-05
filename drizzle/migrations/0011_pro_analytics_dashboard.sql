-- Pro business & creator analytics: owner-scoped, entitlement decided on the server.

CREATE OR REPLACE FUNCTION public.yaj_pro_analytics_access(p_user uuid, p_at timestamptz)
RETURNS text
LANGUAGE sql
STABLE
SET search_path TO ''
AS $$
  SELECT CASE
    WHEN p_user IS NULL OR p_at IS NULL THEN NULL
    WHEN public.ai_quota_user_tier(p_user, p_at) = 'pro' THEN 'pro'
    WHEN public.has_role(p_user, 'admin') THEN 'admin_preview'
    ELSE NULL
  END
$$;

CREATE OR REPLACE FUNCTION public.yaj_pro_analytics_report(p_user uuid, p_days integer, p_now timestamptz)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SET search_path TO ''
AS $$
DECLARE
  v_from timestamptz;
  v_first_day date;
  v_last_day date;
  v_audience jsonb;
  v_feed jsonb;
  v_top jsonb;
  v_daily jsonb;
  v_market jsonb;
  v_local jsonb;
BEGIN
  IF p_user IS NULL OR p_now IS NULL OR p_days IS NULL OR p_days NOT IN (7, 30, 90) THEN
    RAISE EXCEPTION 'invalid_range' USING ERRCODE = '22023';
  END IF;

  v_last_day := (p_now AT TIME ZONE 'UTC')::date;
  v_first_day := v_last_day - (p_days - 1);
  v_from := v_first_day::timestamp AT TIME ZONE 'UTC';

  SELECT jsonb_build_object(
    'followers_total', (SELECT count(*) FROM public.follows f WHERE f.following_id = p_user),
    'following_total', (SELECT count(*) FROM public.follows f WHERE f.follower_id = p_user),
    'new_followers', (SELECT count(*) FROM public.follows f
                      WHERE f.following_id = p_user AND f.created_at >= v_from AND f.created_at <= p_now)
  ) INTO v_audience;

  SELECT jsonb_build_object(
    'posts_total', (SELECT count(*) FROM public.posts p WHERE p.user_id = p_user),
    'posts_in_range', (SELECT count(*) FROM public.posts p
                       WHERE p.user_id = p_user AND p.created_at >= v_from AND p.created_at <= p_now),
    'post_views_all_time', (SELECT COALESCE(sum(p.views), 0) FROM public.posts p WHERE p.user_id = p_user),
    'comments_received', (SELECT count(*) FROM public.post_comments c
                          JOIN public.posts p ON p.id = c.post_id
                          WHERE p.user_id = p_user AND c.user_id <> p_user
                            AND c.created_at >= v_from AND c.created_at <= p_now),
    'reactions_received', (SELECT count(*) FROM public.post_reactions r
                           JOIN public.posts p ON p.id = r.post_id
                           WHERE p.user_id = p_user AND r.user_id <> p_user
                             AND r.created_at >= v_from AND r.created_at <= p_now),
    'likes_received', (SELECT count(*) FROM public.likes l
                       JOIN public.posts p ON p.id = l.content_id
                       WHERE l.content_type = 'post' AND p.user_id = p_user AND l.user_id <> p_user
                         AND l.created_at >= v_from AND l.created_at <= p_now),
    'media_likes_received', (
      SELECT count(*) FROM public.likes l
      WHERE l.user_id <> p_user AND l.created_at >= v_from AND l.created_at <= p_now
        AND ((l.content_type = 'song' AND EXISTS (SELECT 1 FROM public.songs s WHERE s.id = l.content_id AND s.user_id = p_user))
          OR (l.content_type = 'video' AND EXISTS (SELECT 1 FROM public.videos v WHERE v.id = l.content_id AND v.user_id = p_user))
          OR (l.content_type = 'podcast' AND EXISTS (SELECT 1 FROM public.podcasts d WHERE d.id = l.content_id AND d.user_id = p_user))))
  ) INTO v_feed;

  WITH eng AS (
    SELECT c.post_id, 1 AS comments, 0 AS reactions, 0 AS likes
    FROM public.post_comments c JOIN public.posts p ON p.id = c.post_id
    WHERE p.user_id = p_user AND c.user_id <> p_user AND c.created_at >= v_from AND c.created_at <= p_now
    UNION ALL
    SELECT r.post_id, 0, 1, 0
    FROM public.post_reactions r JOIN public.posts p ON p.id = r.post_id
    WHERE p.user_id = p_user AND r.user_id <> p_user AND r.created_at >= v_from AND r.created_at <= p_now
    UNION ALL
    SELECT l.content_id, 0, 0, 1
    FROM public.likes l JOIN public.posts p ON p.id = l.content_id
    WHERE l.content_type = 'post' AND p.user_id = p_user AND l.user_id <> p_user
      AND l.created_at >= v_from AND l.created_at <= p_now
  ), ranked AS (
    SELECT e.post_id, sum(e.comments) AS comments, sum(e.reactions) AS reactions, sum(e.likes) AS likes
    FROM eng e GROUP BY e.post_id
    ORDER BY sum(e.comments) + sum(e.reactions) + sum(e.likes) DESC, e.post_id
    LIMIT 5
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
           'post_id', k.post_id,
           'caption', left(COALESCE(p.caption, ''), 80),
           'created_at', p.created_at,
           'comments', k.comments, 'reactions', k.reactions, 'likes', k.likes)
           ORDER BY k.comments + k.reactions + k.likes DESC, k.post_id), '[]'::jsonb)
  INTO v_top
  FROM ranked k JOIN public.posts p ON p.id = k.post_id;

  WITH days AS (
    SELECT g::date AS day FROM generate_series(v_first_day::timestamp, v_last_day::timestamp, interval '1 day') g
  ), fol AS (
    SELECT (f.created_at AT TIME ZONE 'UTC')::date AS day, count(*) AS n
    FROM public.follows f
    WHERE f.following_id = p_user AND f.created_at >= v_from AND f.created_at <= p_now
    GROUP BY 1
  ), eng AS (
    SELECT x.day, count(*) AS n FROM (
      SELECT (c.created_at AT TIME ZONE 'UTC')::date AS day
      FROM public.post_comments c JOIN public.posts p ON p.id = c.post_id
      WHERE p.user_id = p_user AND c.user_id <> p_user AND c.created_at >= v_from AND c.created_at <= p_now
      UNION ALL
      SELECT (r.created_at AT TIME ZONE 'UTC')::date
      FROM public.post_reactions r JOIN public.posts p ON p.id = r.post_id
      WHERE p.user_id = p_user AND r.user_id <> p_user AND r.created_at >= v_from AND r.created_at <= p_now
      UNION ALL
      SELECT (l.created_at AT TIME ZONE 'UTC')::date
      FROM public.likes l JOIN public.posts p ON p.id = l.content_id
      WHERE l.content_type = 'post' AND p.user_id = p_user AND l.user_id <> p_user
        AND l.created_at >= v_from AND l.created_at <= p_now
    ) x GROUP BY x.day
  )
  SELECT jsonb_agg(jsonb_build_object(
           'day', to_char(d.day, 'YYYY-MM-DD'),
           'new_followers', COALESCE(fol.n, 0),
           'engagement', COALESCE(eng.n, 0)) ORDER BY d.day)
  INTO v_daily
  FROM days d LEFT JOIN fol ON fol.day = d.day LEFT JOIN eng ON eng.day = d.day;

  SELECT jsonb_build_object(
    'listings_active', (SELECT count(*) FROM public.marketplace_listings m
                        WHERE m.seller_id = p_user AND m.status = 'active' AND m.deleted_at IS NULL),
    'listings_created', (SELECT count(*) FROM public.marketplace_listings m
                         WHERE m.seller_id = p_user AND m.created_at >= v_from AND m.created_at <= p_now),
    'listing_views_all_time', (SELECT COALESCE(sum(m.views_count), 0) FROM public.marketplace_listings m
                               WHERE m.seller_id = p_user),
    'orders_received', (SELECT count(*) FROM public.marketplace_carts c
                        WHERE c.seller_id = p_user AND c.status IN ('submitted', 'approved', 'ready', 'completed')
                          AND c.created_at >= v_from AND c.created_at <= p_now),
    'orders_completed', (SELECT count(*) FROM public.marketplace_carts c
                         WHERE c.seller_id = p_user AND c.status = 'completed'
                           AND COALESCE(GREATEST(c.seller_completed_at, c.buyer_completed_at), c.updated_at) >= v_from
                           AND COALESCE(GREATEST(c.seller_completed_at, c.buyer_completed_at), c.updated_at) <= p_now),
    'completed_order_value', (SELECT COALESCE(sum(i.qty * i.unit_price), 0)
                              FROM public.marketplace_carts c
                              JOIN public.marketplace_cart_items i ON i.cart_id = c.id
                              WHERE c.seller_id = p_user AND c.status = 'completed'
                                AND COALESCE(GREATEST(c.seller_completed_at, c.buyer_completed_at), c.updated_at) >= v_from
                                AND COALESCE(GREATEST(c.seller_completed_at, c.buyer_completed_at), c.updated_at) <= p_now),
    'offers_received', (SELECT count(*) FROM public.marketplace_offers o
                        WHERE o.seller_id = p_user AND o.created_at >= v_from AND o.created_at <= p_now),
    'digital_sales', (SELECT count(*) FROM public.purchases pu
                      JOIN public.store_products sp ON sp.id = pu.product_id
                      WHERE sp.user_id = p_user AND pu.created_at >= v_from AND pu.created_at <= p_now),
    'digital_sales_amount', (SELECT COALESCE(sum(pu.amount), 0) FROM public.purchases pu
                             JOIN public.store_products sp ON sp.id = pu.product_id
                             WHERE sp.user_id = p_user AND pu.created_at >= v_from AND pu.created_at <= p_now),
    'store_reviews', (SELECT count(*) FROM public.store_seller_reviews sr
                      WHERE sr.seller_id = p_user AND sr.created_at >= v_from AND sr.created_at <= p_now),
    'store_review_average', (SELECT round(avg(sr.score), 2) FROM public.store_seller_reviews sr
                             WHERE sr.seller_id = p_user AND sr.created_at >= v_from AND sr.created_at <= p_now)
  ) INTO v_market;

  SELECT jsonb_build_object(
    'gigs_posted', (SELECT count(*) FROM public.gig_listings g
                    WHERE g.poster_id = p_user AND g.created_at >= v_from AND g.created_at <= p_now),
    'interest_received', (SELECT count(*) FROM public.gig_interests gi
                          JOIN public.gig_listings g ON g.id = gi.gig_id
                          WHERE g.poster_id = p_user AND gi.user_id <> p_user
                            AND gi.created_at >= v_from AND gi.created_at <= p_now),
    'interest_sent', (SELECT count(*) FROM public.gig_interests gi
                      WHERE gi.user_id = p_user AND gi.created_at >= v_from AND gi.created_at <= p_now),
    'jobs_assigned', (SELECT count(*) FROM public.gig_listings g
                      WHERE g.assigned_to = p_user AND g.assigned_at >= v_from AND g.assigned_at <= p_now),
    'jobs_completed', (SELECT count(*) FROM public.gig_listings g
                       WHERE g.assigned_to = p_user AND g.status = 'completed'
                         AND g.completed_at >= v_from AND g.completed_at <= p_now),
    'ratings_received', (SELECT count(*) FROM public.user_ratings ur
                         WHERE ur.ratee_id = p_user AND ur.created_at >= v_from AND ur.created_at <= p_now),
    'rating_average', (SELECT round(avg(ur.score), 2) FROM public.user_ratings ur
                       WHERE ur.ratee_id = p_user AND ur.created_at >= v_from AND ur.created_at <= p_now),
    'ratings_all_time', (SELECT count(*) FROM public.user_ratings ur WHERE ur.ratee_id = p_user),
    'rating_average_all_time', (SELECT round(avg(ur.score), 2) FROM public.user_ratings ur WHERE ur.ratee_id = p_user)
  ) INTO v_local;

  RETURN jsonb_build_object(
    'range', jsonb_build_object('days', p_days, 'from', to_char(v_first_day, 'YYYY-MM-DD'),
                                'to', to_char(v_last_day, 'YYYY-MM-DD'), 'timezone', 'UTC'),
    'generated_at', p_now,
    'audience', v_audience,
    'feed', v_feed,
    'top_posts', v_top,
    'daily', v_daily,
    'marketplace', v_market,
    'local_help', v_local
  );
END
$$;

CREATE OR REPLACE FUNCTION public.yaj_pro_analytics(p_days integer DEFAULT 30)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_now timestamptz := now();
  v_access text;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'sign_in_required' USING ERRCODE = '28000';
  END IF;
  IF p_days IS NULL OR p_days NOT IN (7, 30, 90) THEN
    RAISE EXCEPTION 'invalid_range' USING ERRCODE = '22023';
  END IF;
  v_access := public.yaj_pro_analytics_access(v_user, v_now);
  IF v_access IS NULL THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'pro_required');
  END IF;
  RETURN jsonb_build_object('allowed', true, 'access', v_access)
         || public.yaj_pro_analytics_report(v_user, p_days, v_now);
END
$$;

REVOKE ALL ON FUNCTION public.yaj_pro_analytics_access(uuid, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.yaj_pro_analytics_report(uuid, integer, timestamptz) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.yaj_pro_analytics(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.yaj_pro_analytics_access(uuid, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.yaj_pro_analytics_report(uuid, integer, timestamptz) TO service_role;
GRANT EXECUTE ON FUNCTION public.yaj_pro_analytics(integer) TO authenticated, service_role;