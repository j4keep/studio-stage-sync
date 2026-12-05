-- Membership security step 1: subscription records and AI usage log are written only by the trusted backend.

-- user_subscriptions: clients may only read their own row.
ALTER TABLE public.user_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS us_insert_self ON public.user_subscriptions;
DROP POLICY IF EXISTS us_update_self ON public.user_subscriptions;

REVOKE ALL ON public.user_subscriptions FROM PUBLIC;
REVOKE ALL ON public.user_subscriptions FROM anon;
REVOKE ALL ON public.user_subscriptions FROM authenticated;
GRANT SELECT ON public.user_subscriptions TO authenticated;
GRANT ALL ON public.user_subscriptions TO service_role;

-- ai_usage_events: only the trusted backend writes; admins keep read access through the existing policy.
ALTER TABLE public.ai_usage_events ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.ai_usage_events FROM PUBLIC;
REVOKE ALL ON public.ai_usage_events FROM anon;
REVOKE ALL ON public.ai_usage_events FROM authenticated;
GRANT SELECT ON public.ai_usage_events TO authenticated;
GRANT ALL ON public.ai_usage_events TO service_role;