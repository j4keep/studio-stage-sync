-- Release safety guards. Triggers only; no existing row is rewritten.
-- Trusted backend writes (no signed-in caller) are never restricted.

-- 1. Linked teens cannot undo parent-managed settings on their own row.
CREATE OR REPLACE FUNCTION public.guard_account_safety_parent_lock()
RETURNS trigger LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE v_user uuid := auth.uid();
BEGIN
  IF v_user IS NOT NULL AND OLD.parent_account_id IS NOT NULL
     AND v_user = OLD.user_id AND v_user <> OLD.parent_account_id THEN
    NEW.user_id := OLD.user_id;
    NEW.parent_account_id := OLD.parent_account_id;
    NEW.daily_social_limit_minutes := OLD.daily_social_limit_minutes;
    NEW.games_daily_limit_minutes := OLD.games_daily_limit_minutes;
    NEW.quiet_hours_enabled := OLD.quiet_hours_enabled;
    NEW.quiet_hours_start := OLD.quiet_hours_start;
    NEW.quiet_hours_end := OLD.quiet_hours_end;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_account_safety_parent_lock() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS guard_account_safety_parent_lock ON public.account_safety_policies;
CREATE TRIGGER guard_account_safety_parent_lock BEFORE UPDATE ON public.account_safety_policies
  FOR EACH ROW EXECUTE FUNCTION public.guard_account_safety_parent_lock();

-- 2. Applicants may only withdraw or accept an interview on their own application.
CREATE OR REPLACE FUNCTION public.guard_job_application_applicant_write()
RETURNS trigger LANGUAGE plpgsql SET search_path TO '' AS $$
DECLARE v_user uuid := auth.uid();
BEGIN
  IF v_user IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF NEW.status NOT IN ('applied','reviewing') OR NEW.employer_accepted THEN
      RAISE EXCEPTION 'invalid_new_application' USING ERRCODE = '42501';
    END IF;
    IF jsonb_typeof(NEW.references_json) = 'object' AND NEW.references_json ? 'yaj_interview' THEN
      NEW.references_json := NEW.references_json - 'yaj_interview';
    END IF;
    RETURN NEW;
  END IF;
  IF v_user = OLD.applicant_id AND NOT EXISTS (
       SELECT 1 FROM public.job_listings j WHERE j.id = OLD.job_id AND j.employer_id = v_user) THEN
    IF NEW.job_id IS DISTINCT FROM OLD.job_id OR NEW.applicant_id IS DISTINCT FROM OLD.applicant_id
       OR NEW.employer_accepted IS DISTINCT FROM OLD.employer_accepted
       OR (NEW.status IS DISTINCT FROM OLD.status AND NEW.status <> 'withdrawn')
       OR (CASE WHEN jsonb_typeof(NEW.references_json) = 'object' THEN NEW.references_json -> 'yaj_interview' END)
          IS DISTINCT FROM
          (CASE WHEN jsonb_typeof(OLD.references_json) = 'object' THEN OLD.references_json -> 'yaj_interview' END) THEN
      RAISE EXCEPTION 'applicant_change_not_allowed' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_job_application_applicant_write() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS guard_job_application_applicant_write ON public.job_applications;
CREATE TRIGGER guard_job_application_applicant_write BEFORE INSERT OR UPDATE ON public.job_applications
  FOR EACH ROW EXECUTE FUNCTION public.guard_job_application_applicant_write();

-- 3. Members can only start the eight launch games; existing games are untouched.
CREATE OR REPLACE FUNCTION public.guard_game_launch_catalog()
RETURNS trigger LANGUAGE plpgsql SET search_path TO '' AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NEW.game_type NOT IN
     ('pool','knock_hockey','sugar_rush','bingo','connect_four','trivia','yaj_dash','tic_tac_toe') THEN
    RAISE EXCEPTION 'Unsupported game type' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_game_launch_catalog() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS guard_game_launch_catalog ON public.games;
CREATE TRIGGER guard_game_launch_catalog BEFORE INSERT ON public.games
  FOR EACH ROW EXECUTE FUNCTION public.guard_game_launch_catalog();