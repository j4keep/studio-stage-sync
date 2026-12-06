-- Preserve only validated scheduling metadata in masked application responses.
-- Do not return applicant references, contact details or external links in masked rows.
CREATE OR REPLACE FUNCTION public.yaj_mask_application(_row public.job_applications)
RETURNS jsonb LANGUAGE sql IMMUTABLE SET search_path='' AS $$
SELECT CASE WHEN NOT COALESCE(_row.anonymous_mode,false) THEN to_jsonb(_row)
ELSE to_jsonb(_row) || jsonb_build_object(
 'full_name','Anonymous applicant','email',NULL,'phone',NULL,'address',NULL,
 'linkedin_url',NULL,'portfolio_url',NULL,'resume_url',NULL,'resume_snapshot',NULL,
 'expected_salary',NULL,'target_pay_rate',NULL,
 'references_json', CASE WHEN _row.status='interview' AND jsonb_typeof(_row.references_json->'yaj_interview')='object'
 THEN jsonb_build_object('yaj_interview',jsonb_build_object(
 'at',_row.references_json->'yaj_interview'->'at',
 'join_deadline',_row.references_json->'yaj_interview'->'join_deadline',
 'call_kind',_row.references_json->'yaj_interview'->'call_kind',
 'room','job-interview-'||_row.id::text,
 'invited_at',_row.references_json->'yaj_interview'->'invited_at'))
 ELSE NULL END)
END
$$;
