import { supabase } from "@/integrations/supabase/client";
export const RESUME_BUCKET = "private-resumes";
export const RESUME_PREFIX = "private-resume:";
export async function openPrivateResume(ref: string) {
  if (!ref.startsWith(RESUME_PREFIX)) throw new Error("Legacy résumé link unavailable. Ask the applicant to upload a private copy.");
  const path = ref.slice(RESUME_PREFIX.length);
  if (!/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(pdf|doc|docx)$/i.test(path)) throw new Error("Invalid résumé reference");
  const { data, error } = await supabase.storage.from(RESUME_BUCKET).createSignedUrl(path, 60);
  if (error || !data?.signedUrl) throw new Error("Résumé unavailable or access denied");
  return data.signedUrl;
}
