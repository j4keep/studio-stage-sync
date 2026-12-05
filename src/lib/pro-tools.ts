import { supabase } from "@/integrations/supabase/client";

/** Pro seller & employer tools. The backend decides access; nothing here is trusted. */
export type ProToolsAccess =
  | { allowed: true; access: "pro" | "admin_preview" }
  | { allowed: false; reason: string };

export type ApplicantOrganizerItem = { application_id: string; shortlisted: boolean; note: string };
export type BulkListingAction = "activate" | "deactivate";

const rpc = async <T,>(name: string, args?: Record<string, unknown>): Promise<T> => {
  const { data, error } = await (supabase as any).rpc(name, args);
  if (error) throw error;
  return data as T;
};

export const getProToolsAccess = () => rpc<ProToolsAccess>("yaj_pro_tools_access");

export const bulkSetListingStatus = (listingIds: string[], action: BulkListingAction) =>
  rpc<ProToolsAccess & { updated?: number; status?: string }>("yaj_pro_bulk_set_listing_status", {
    p_listing_ids: listingIds,
    p_action: action,
  });

export const loadApplicantOrganizer = (jobId: string) =>
  rpc<ProToolsAccess & { items?: ApplicantOrganizerItem[] }>("yaj_pro_applicant_organizer", { p_job_id: jobId });

export const saveApplicantOrganizer = (applicationId: string, shortlisted: boolean, note: string) =>
  rpc<ProToolsAccess & { shortlisted?: boolean; note?: string }>("yaj_pro_set_applicant_organizer", {
    p_application_id: applicationId,
    p_shortlisted: shortlisted,
    p_note: note,
  });

export const PRO_NOTE_MAX = 2000;

/** Plain-language reason for a refused Pro tool request. */
export function proToolsErrorMessage(err: unknown): string {
  const code = String((err as { message?: string })?.message ?? "");
  if (code.includes("not_your_listing")) return "Nothing was changed: one of the selected listings is not yours or no longer exists.";
  if (code.includes("not_eligible")) return "Nothing was changed: one of the selected listings can't be switched right now. Refresh and try again.";
  if (code.includes("invalid_selection")) return "Select between 1 and 100 listings.";
  if (code.includes("not_your_applicant") || code.includes("not_your_job")) return "That applicant is not on one of your jobs.";
  if (code.includes("invalid_input")) return `Notes can be up to ${PRO_NOTE_MAX} characters.`;
  if (code.includes("sign_in_required")) return "Sign in to continue.";
  return "Something went wrong and nothing was changed. Check your connection and try again.";
}
