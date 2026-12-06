-- Server-owned minute reservations, shared across devices, UTC calendar day.
-- This protects the counter, but is not a complete API-level social access gate.
CREATE TABLE public.social_usage_minutes (
 user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
 minute_start timestamptz NOT NULL,
 PRIMARY KEY(user_id,minute_start)
);
ALTER TABLE public.social_usage_minutes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.social_usage_minutes FROM PUBLIC,anon,authenticated;
-- Preserve pre-existing recorded minutes for the current UTC date; do not reset them at rollout.
CREATE TABLE public.social_usage_baseline (
 user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
 usage_date date NOT NULL,
 minutes integer NOT NULL CHECK(minutes>=0)
);
ALTER TABLE public.social_usage_baseline ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.social_usage_baseline FROM PUBLIC,anon,authenticated;
INSERT INTO public.social_usage_baseline(user_id,usage_date,minutes)
SELECT user_id,social_usage_date,greatest(social_minutes_used_today,0)
FROM public.account_safety_policies WHERE social_usage_date=(now() AT TIME ZONE 'UTC')::date;
CREATE FUNCTION public.yaj_social_usage(p_reserve boolean DEFAULT false)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE
 u uuid:=auth.uid(); t timestamptz:=clock_timestamp(); d date; m timestamptz; n integer; lim integer; teen boolean;
BEGIN
 IF u IS NULL THEN RAISE EXCEPTION 'sign_in_required' USING ERRCODE='28000'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('social-usage:'||u::text,0));
 t:=clock_timestamp(); d:=(t AT TIME ZONE 'UTC')::date; m:=date_trunc('minute',t);
 SELECT age_band='teen',daily_social_limit_minutes INTO teen,lim FROM public.account_safety_policies WHERE user_id=u;
 IF NOT FOUND THEN RAISE EXCEPTION 'safety_policy_missing'; END IF;
 IF teen THEN lim:=COALESCE(lim,120); END IF;
 SELECT count(*)::integer INTO n FROM public.social_usage_minutes
 WHERE user_id=u AND minute_start>=d::timestamp AT TIME ZONE 'UTC' AND minute_start<(d+1)::timestamp AT TIME ZONE 'UTC';
 n:=n+COALESCE((SELECT minutes FROM public.social_usage_baseline WHERE user_id=u AND usage_date=d),0);
 IF p_reserve IS TRUE AND (lim IS NULL OR n<lim) THEN
 INSERT INTO public.social_usage_minutes VALUES(u,m) ON CONFLICT DO NOTHING;
 IF FOUND THEN n:=n+1; END IF;
 END IF;
 RETURN jsonb_build_object('usage_date',d,'used',n,'limit',lim,'allowed',lim IS NULL OR n<lim,'resets_at',(d+1)::timestamp AT TIME ZONE 'UTC');
END $$;
REVOKE ALL ON FUNCTION public.yaj_social_usage(boolean) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.yaj_social_usage(boolean) TO authenticated;
-- Protect the legacy fields and prevent unlinked teens from increasing their own limit.
CREATE FUNCTION public.guard_social_usage_counter() RETURNS trigger LANGUAGE plpgsql SET search_path='' AS $$
BEGIN
 IF auth.uid() IS NULL THEN RETURN NEW; END IF;
 IF TG_OP='INSERT' THEN
 NEW.social_minutes_used_today:=0; NEW.social_usage_date:=NULL;
 IF NEW.age_band='teen' THEN NEW.daily_social_limit_minutes:=120; END IF;
 ELSE
 NEW.social_minutes_used_today:=OLD.social_minutes_used_today; NEW.social_usage_date:=OLD.social_usage_date;
 IF OLD.age_band='teen' AND auth.uid()=OLD.user_id THEN
 NEW.daily_social_limit_minutes:=COALESCE(OLD.daily_social_limit_minutes,120);
 END IF;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_social_usage_counter() FROM PUBLIC,anon,authenticated;
CREATE TRIGGER zz_guard_social_usage_counter BEFORE INSERT OR UPDATE ON public.account_safety_policies FOR EACH ROW EXECUTE FUNCTION public.guard_social_usage_counter();
