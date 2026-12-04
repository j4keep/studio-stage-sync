-- Existing accounts created before age onboarding was introduced may need one
-- correction of an incorrectly stored birth date. This does not apply to new accounts.
ALTER TABLE public.account_safety_policies
  ADD COLUMN IF NOT EXISTS age_correction_used_at timestamptz;

-- Keep a previously recorded birth date and derived age band from being rewritten
-- through the generic safety-settings update policy.
CREATE OR REPLACE FUNCTION public.guard_account_safety_age()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF OLD.date_of_birth IS NOT NULL
    AND NEW.date_of_birth IS DISTINCT FROM OLD.date_of_birth
    AND current_setting('yaj.legacy_dob_correction', true) IS DISTINCT FROM 'on'
  THEN
    RAISE EXCEPTION 'Date of birth is locked. Contact YAJ support for an age correction.';
  END IF;
  NEW.age_band := public.yaj_age_band_from_dob(NEW.date_of_birth);
  NEW.youth_mode := (NEW.age_band = 'teen');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guard_account_safety_age_change ON public.account_safety_policies;
CREATE TRIGGER guard_account_safety_age_change
  BEFORE UPDATE ON public.account_safety_policies
  FOR EACH ROW EXECUTE FUNCTION public.guard_account_safety_age();

-- An authenticated, email-confirmed legacy user may correct their DOB exactly once.
-- This correction is restricted to accounts wrongly blocked as under 13; existing
-- adult/teen accounts cannot use it to change their age.
CREATE OR REPLACE FUNCTION public.confirm_legacy_date_of_birth(
  p_dob date,
  p_country text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_created timestamptz;
  v_confirmed timestamptz;
  v_country text;
  v_existing_country text;
  v_age integer;
  v_policy public.account_safety_policies%ROWTYPE;
  v_teen boolean;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'Sign in to confirm your date of birth'; END IF;

  SELECT u.created_at, COALESCE(u.email_confirmed_at, u.confirmed_at),
         u.raw_user_meta_data->>'country_code'
    INTO v_created, v_confirmed, v_existing_country
  FROM auth.users u WHERE u.id = v_user;

  IF v_created IS NULL OR v_created >= timestamptz '2026-10-22 00:00:00+00'
     OR v_confirmed IS NULL
  THEN
    RAISE EXCEPTION 'Automatic correction is only available for verified legacy accounts. Contact support.';
  END IF;

  SELECT * INTO v_policy
  FROM public.account_safety_policies
  WHERE user_id = v_user
  FOR UPDATE;

  IF NOT FOUND OR v_policy.age_correction_used_at IS NOT NULL
     OR v_policy.age_band <> 'under_13'
  THEN
    RAISE EXCEPTION 'This account is not eligible for a one-time age correction. Contact support.';
  END IF;

  IF p_dob IS NULL OR p_dob > CURRENT_DATE OR p_dob < (CURRENT_DATE - INTERVAL '121 years')::date
  THEN RAISE EXCEPTION 'Enter a valid date of birth'; END IF;

  v_country := COALESCE(NULLIF(v_existing_country, ''), NULLIF(upper(trim(p_country)), ''));
  IF v_country IS NULL OR v_country NOT IN ('US','CA','GB','AU') THEN
    RAISE EXCEPTION 'Select a supported country of residence';
  END IF;
  v_age := EXTRACT(YEAR FROM age(CURRENT_DATE, p_dob))::int;
  IF v_age < CASE WHEN v_country = 'AU' THEN 16 ELSE 13 END THEN
    RAISE EXCEPTION 'This date of birth does not meet the minimum signup age for your country';
  END IF;
  v_teen := v_age < 18;

  PERFORM set_config('yaj.legacy_dob_correction', 'on', true);
  UPDATE public.account_safety_policies
  SET date_of_birth = p_dob,
      age_band = CASE WHEN v_teen THEN 'teen' ELSE 'adult' END,
      youth_mode = v_teen,
      youth_welcome_seen_at = CASE WHEN v_teen THEN NULL ELSE youth_welcome_seen_at END,
      daily_social_limit_minutes = CASE WHEN v_teen THEN 120 ELSE NULL END,
      continuous_reminder_minutes = CASE WHEN v_teen THEN 45 ELSE NULL END,
      quiet_hours_enabled = v_teen,
      quiet_hours_start = CASE WHEN v_teen THEN TIME '22:00' ELSE NULL END,
      quiet_hours_end = CASE WHEN v_teen THEN TIME '06:00' ELSE NULL END,
      profile_privacy = CASE WHEN v_teen THEN 'private' ELSE 'public' END,
      dm_permission = CASE WHEN v_teen THEN 'friends_and_approved' ELSE 'everyone' END,
      location_permission = 'off',
      games_daily_limit_minutes = CASE WHEN v_teen THEN 60 ELSE NULL END,
      dating_allowed = NOT v_teen,
      age_correction_used_at = now(),
      updated_at = now()
  WHERE user_id = v_user;

  -- Keep auth metadata consistent so first-login fallback never restores old DOB.
  UPDATE auth.users
  SET raw_user_meta_data = COALESCE(raw_user_meta_data, '{}'::jsonb)
      || jsonb_build_object('date_of_birth', p_dob::text,
                            'age_band', CASE WHEN v_teen THEN 'teen' ELSE 'adult' END,
                            'country_code', v_country)
  WHERE id = v_user;
END;
$$;
REVOKE ALL ON FUNCTION public.confirm_legacy_date_of_birth(date,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_legacy_date_of_birth(date,text) TO authenticated;
