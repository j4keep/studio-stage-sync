-- Employer writes use a narrowly scoped RPC; do not expose anonymous applications via SELECT.
CREATE OR REPLACE FUNCTION public.yaj_employer_update_application(p_id uuid, p_status text, p_invite jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE
  v_user uuid := auth.uid();
  v_app public.job_applications%ROWTYPE;
  v_start timestamptz;
  v_deadline timestamptz;
  v_invite jsonb;
BEGIN
  IF v_user IS NULL THEN RAISE EXCEPTION 'sign_in_required' USING ERRCODE='28000'; END IF;
  IF p_status IS NULL OR p_status NOT IN ('reviewing','interview','offered','hired','rejected') THEN
    RAISE EXCEPTION 'invalid_status' USING ERRCODE='22023';
  END IF;
  SELECT a.* INTO v_app FROM public.job_applications a JOIN public.job_listings j ON j.id=a.job_id
    WHERE a.id=p_id AND j.employer_id=v_user FOR UPDATE OF a,j;
  IF NOT FOUND THEN RAISE EXCEPTION 'not_your_application' USING ERRCODE='42501'; END IF;
  IF v_app.status='withdrawn' THEN RAISE EXCEPTION 'application_withdrawn' USING ERRCODE='22023'; END IF;
  IF p_status='interview' THEN
    IF p_invite IS NULL OR jsonb_typeof(p_invite)<>'object' OR
      COALESCE(p_invite->>'call_kind','') NOT IN ('audio','video') THEN
      RAISE EXCEPTION 'invalid_interview' USING ERRCODE='22023';
    END IF;
    v_start := (p_invite->>'at')::timestamptz;
    v_deadline := (p_invite->>'join_deadline')::timestamptz;
    IF v_start IS NULL OR v_deadline IS NULL OR NOT isfinite(v_start) OR NOT isfinite(v_deadline)
      OR v_deadline<=v_start OR v_start<=now() THEN
      RAISE EXCEPTION 'invalid_interview_dates' USING ERRCODE='22023';
    END IF;
    IF length(COALESCE(p_invite->>'external_url',''))>2048 OR
      (NULLIF(p_invite->>'external_url','') IS NOT NULL AND p_invite->>'external_url' !~* '^https://[^[:space:]]+$') THEN
      RAISE EXCEPTION 'invalid_interview_link' USING ERRCODE='22023';
    END IF;
    v_invite := jsonb_build_object('at',v_start,'join_deadline',v_deadline,'call_kind',p_invite->>'call_kind',
      'room','job-interview-'||p_id::text,'external_url',NULLIF(p_invite->>'external_url',''),'invited_at',now());
    UPDATE public.job_applications SET status=p_status, applicant_accepted=false,
      references_json=jsonb_set(CASE WHEN jsonb_typeof(references_json)='object' THEN references_json ELSE '{}'::jsonb END,
      '{yaj_interview}',v_invite,true), updated_at=now() WHERE id=p_id;
  ELSE
    IF p_invite IS NOT NULL THEN RAISE EXCEPTION 'unexpected_interview' USING ERRCODE='22023'; END IF;
    UPDATE public.job_applications SET status=p_status, updated_at=now() WHERE id=p_id;
  END IF;
  RETURN jsonb_build_object('id',p_id,'status',p_status,'invite',v_invite);
END $$;
REVOKE ALL ON FUNCTION public.yaj_employer_update_application(uuid,text,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.yaj_employer_update_application(uuid,text,jsonb) TO authenticated;
