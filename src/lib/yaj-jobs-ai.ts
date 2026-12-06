import { supabase } from "@/integrations/supabase/client";

export type GigAiResult = {
  title: string;
  description: string;
  category: string;
  market_estimate?: { min: number; max: number; label: string; source_url: string; source_title: string; source_excerpt: string; researched_at: string; scope_warning: string; status: "source_matched" } | null;
  market_research_status?: "ready" | "not_configured" | "no_results" | "error";
  planning_estimate?: { min: number; max: number; unit: string; labor_min: number | null; labor_max: number | null; materials_min: number | null; materials_max: number | null; basis: string; assumptions: string[] } | null;
  tools: string[];
  estimated_hours: number | null;
  budget_min: number | null;
  budget_max: number | null;
  observations?: string[];
  materials?: { name: string; quantity: number | null; unit: string; unit_cost: number | null; extended_cost: number | null }[];
  measurements_needed?: string[];
  labor?: { hours_min: number | null; hours_max: number | null; hourly_rate: number | null; subtotal_min: number | null; subtotal_max: number | null };
  other_costs?: { name: string; amount: number | null }[];
  confidence?: "low" | "medium";
  inspection_required?: boolean;
  cost_basis?: string;
  assumptions?: string[];
  urgency: "today" | "this_week" | "flexible";
  tips: string;
};

export type ResumeAiResult = {
  summary: string;
  skills: string[];
  experience: { title: string; company: string; location?: string; start: string; end: string; bullets: string[] }[];
  education: { school: string; degree: string; start: string; end: string }[];
  certifications: string[];
  links: string[];
};

async function callAi<T>(payload: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke("yaj-jobs-ai", { body: payload });
  if (error) {
    let message = error.message;
    const response = (error as { context?: Response }).context;
    if (response && typeof response.json === "function") {
      try {
        const body = await response.clone().json();
        if (typeof body?.error === "string") message = body.error;
      } catch { /* retain original error */ }
    }
    throw new Error(message);
  }
  if ((data as any)?.error) throw new Error((data as any).error);
  return (data as any).result as T;
}

/** Convert File → base64 data URL (for photo attachments). */
export function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result as string);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

export async function analyzeGigPhotos(images: string[], notes?: string, location?: string) {
  return callAi<GigAiResult>({ mode: "gig_assistant", images, notes, location });
}

export async function buildResume(raw: string, existing?: Partial<ResumeAiResult>) {
  return callAi<ResumeAiResult>({ mode: "resume_builder", raw, existing });
}

export async function generateCoverLetter(job: any, resume?: any, notes?: string) {
  const res = await callAi<{ cover_letter: string }>({ mode: "cover_letter", job, resume, notes });
  return res.cover_letter;
}
