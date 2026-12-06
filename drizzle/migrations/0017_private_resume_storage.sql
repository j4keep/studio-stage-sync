-- Private résumé objects: owner or employer of a nonanonymous matching application.
INSERT INTO storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
VALUES ('private-resumes','private-resumes',false,10485760,ARRAY['application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
ON CONFLICT (id) DO UPDATE SET public=false,file_size_limit=10485760,allowed_mime_types=EXCLUDED.allowed_mime_types;
CREATE FUNCTION public.yaj_can_read_resume(p_name text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path='' AS $$
 SELECT auth.uid() IS NOT NULL AND EXISTS (
 SELECT 1 FROM public.job_applications a JOIN public.job_listings j ON j.id=a.job_id
 WHERE j.employer_id=auth.uid() AND NOT COALESCE(a.anonymous_mode,false)
 AND a.status NOT IN ('withdrawn','rejected')
 AND a.resume_url='private-resume:'||p_name
 AND split_part(p_name,'/',1)=a.applicant_id::text)
$$;
REVOKE ALL ON FUNCTION public.yaj_can_read_resume(text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.yaj_can_read_resume(text) TO authenticated;
CREATE POLICY "Private resume owner upload" ON storage.objects FOR INSERT TO authenticated
WITH CHECK (bucket_id='private-resumes' AND split_part(name,'/',1)=auth.uid()::text AND name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.(pdf|doc|docx)$');
CREATE POLICY "Private resume authorized read" ON storage.objects FOR SELECT TO authenticated
USING (bucket_id='private-resumes' AND (split_part(name,'/',1)=auth.uid()::text OR public.yaj_can_read_resume(name)));
-- Old clients must fail closed instead of leaking new documents into public media.
CREATE POLICY "No public resume uploads" ON storage.objects AS RESTRICTIVE FOR INSERT TO authenticated
WITH CHECK (bucket_id<>'media' OR lower(split_part(name,'/',1))<>'resumes');
