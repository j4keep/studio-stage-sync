-- Pro seller & employer tools: owner-only bulk listing status changes and a
-- private applicant shortlist/notes organizer. Entitlement is decided here,
-- never by the caller: active paid Pro with valid dates, or admin preview.

CREATE TABLE public.job_applicant_notes (
  application_id uuid PRIMARY KEY REFERENCES public.job_applications(id) ON DELETE CASCADE,
  employer_id uuid NOT NULL,
  shortlisted boolean NOT NULL DEFAULT false,
  note text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT job_applicant_notes_note_len CHECK (char_length(note) <= 2000)
);
CREATE INDEX job_applicant_notes_employer_idx ON public.job_applicant_notes (employer_id);

REVOKE ALL ON public.job_applicant_notes FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.job_applicant_notes TO service_role;
ALTER TABLE public.job_applicant_notes ENABLE ROW LEVEL SECURITY;
-- No policies on purpose: reachable only through the functions below.

CREATE OR REPLACE FUNCTION public.yaj_pro_tools_access()
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_access text;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'sign_in_required' USING ERRCODE = '28000';
  END IF;
  v_access := public.yaj_pro_analytics_access(v_user, now());
  IF v_access IS NULL THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'pro_required');
  END IF;
  RETURN jsonb_build_object('allowed', true, 'access', v_access);
END
$$;

CREATE OR REPLACE FUNCTION public.yaj_pro_bulk_set_listing_status(p_listing_ids uuid[], p_action text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_access text;
  v_ids uuid[];
  v_found integer;
  v_foreign integer;
  v_bad integer;
  v_from text;
  v_to text;
  v_updated integer;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'sign_in_required' USING ERRCODE = '28000';
  END IF;
  v_access := public.yaj_pro_analytics_access(v_user, now());
  IF v_access IS NULL THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'pro_required');
  END IF;

  IF p_action = 'activate' THEN v_from := 'draft'; v_to := 'active';
  ELSIF p_action = 'deactivate' THEN v_from := 'active'; v_to := 'draft';
  ELSE RAISE EXCEPTION 'invalid_action' USING ERRCODE = '22023';
  END IF;

  IF p_listing_ids IS NULL OR array_position(p_listing_ids, NULL) IS NOT NULL THEN
    RAISE EXCEPTION 'invalid_selection' USING ERRCODE = '22023';
  END IF;
  SELECT array_agg(DISTINCT x ORDER BY x) INTO v_ids FROM unnest(p_listing_ids) x;
  IF v_ids IS NULL OR cardinality(v_ids) < 1 OR cardinality(v_ids) > 100 THEN
    RAISE EXCEPTION 'invalid_selection' USING ERRCODE = '22023';
  END IF;

  -- Lock every target first so ownership and status cannot change mid-check.
  WITH locked AS (
    SELECT m.seller_id, m.status, m.deleted_at, m.title, m.quantity, m.listing_type, m.price
    FROM public.marketplace_listings m
    WHERE m.id = ANY (v_ids)
    ORDER BY m.id
    FOR UPDATE
  )
  SELECT count(*),
         count(*) FILTER (WHERE l.seller_id <> v_user),
         count(*) FILTER (WHERE l.deleted_at IS NOT NULL OR l.status <> v_from
                            OR (p_action = 'activate' AND (
                                  btrim(COALESCE(l.title, '')) = '' OR l.quantity < 1
                                  OR (l.listing_type = 'five_under'
                                      AND (l.price IS NULL OR l.price < 1 OR l.price > 5)))))
  INTO v_found, v_foreign, v_bad
  FROM locked l;

  -- A missing listing and someone else's listing are refused the same way.
  IF v_found <> cardinality(v_ids) OR v_foreign > 0 THEN
    RAISE EXCEPTION 'not_your_listing' USING ERRCODE = '42501';
  END IF;
  IF v_bad > 0 THEN
    RAISE EXCEPTION 'not_eligible' USING ERRCODE = '22023',
      DETAIL = v_bad::text;
  END IF;

  UPDATE public.marketplace_listings m
     SET status = v_to, updated_at = now()
   WHERE m.id = ANY (v_ids) AND m.seller_id = v_user AND m.status = v_from AND m.deleted_at IS NULL;
  GET DIAGNOSTICS v_updated = ROW_COUNT;

  RETURN jsonb_build_object('allowed', true, 'access', v_access, 'updated', v_updated, 'status', v_to);
END
$$;

CREATE OR REPLACE FUNCTION public.yaj_pro_applicant_organizer(p_job_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_access text;
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'sign_in_required' USING ERRCODE = '28000';
  END IF;
  v_access := public.yaj_pro_analytics_access(v_user, now());
  IF v_access IS NULL THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'pro_required');
  END IF;
  IF p_job_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.job_listings jl WHERE jl.id = p_job_id AND jl.employer_id = v_user
  ) THEN
    RAISE EXCEPTION 'not_your_job' USING ERRCODE = '42501';
  END IF;
  RETURN jsonb_build_object(
    'allowed', true, 'access', v_access,
    'items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
               'application_id', n.application_id, 'shortlisted', n.shortlisted,
               'note', n.note, 'updated_at', n.updated_at))
      FROM public.job_applicant_notes n
      JOIN public.job_applications ja ON ja.id = n.application_id
      WHERE ja.job_id = p_job_id AND n.employer_id = v_user), '[]'::jsonb));
END
$$;

CREATE OR REPLACE FUNCTION public.yaj_pro_set_applicant_organizer(p_application_id uuid, p_shortlisted boolean, p_note text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_user uuid := auth.uid();
  v_access text;
  v_note text := btrim(COALESCE(p_note, ''));
BEGIN
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'sign_in_required' USING ERRCODE = '28000';
  END IF;
  v_access := public.yaj_pro_analytics_access(v_user, now());
  IF v_access IS NULL THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'pro_required');
  END IF;
  IF p_shortlisted IS NULL OR char_length(v_note) > 2000 THEN
    RAISE EXCEPTION 'invalid_input' USING ERRCODE = '22023';
  END IF;
  IF p_application_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.job_applications ja
    JOIN public.job_listings jl ON jl.id = ja.job_id
    WHERE ja.id = p_application_id AND jl.employer_id = v_user
  ) THEN
    RAISE EXCEPTION 'not_your_applicant' USING ERRCODE = '42501';
  END IF;

  IF NOT p_shortlisted AND v_note = '' THEN
    DELETE FROM public.job_applicant_notes n
     WHERE n.application_id = p_application_id AND n.employer_id = v_user;
  ELSE
    INSERT INTO public.job_applicant_notes AS n (application_id, employer_id, shortlisted, note)
    VALUES (p_application_id, v_user, p_shortlisted, v_note)
    ON CONFLICT (application_id) DO UPDATE
      SET shortlisted = EXCLUDED.shortlisted, note = EXCLUDED.note, updated_at = now()
      WHERE n.employer_id = v_user;
  END IF;

  RETURN jsonb_build_object('allowed', true, 'access', v_access,
                            'application_id', p_application_id,
                            'shortlisted', p_shortlisted, 'note', v_note);
END
$$;

REVOKE ALL ON FUNCTION public.yaj_pro_tools_access() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.yaj_pro_bulk_set_listing_status(uuid[], text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.yaj_pro_applicant_organizer(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.yaj_pro_set_applicant_organizer(uuid, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.yaj_pro_tools_access() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.yaj_pro_bulk_set_listing_status(uuid[], text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.yaj_pro_applicant_organizer(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.yaj_pro_set_applicant_organizer(uuid, boolean, text) TO authenticated, service_role;