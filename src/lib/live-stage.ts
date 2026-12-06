import { supabase } from "@/integrations/supabase/client";

export type StageAction = "register" | "open" | "request" | "screen" | "unscreen" | "admit" | "decline" | "revoke" | "end";
export type StageResult = { ok: boolean; reason?: string; applied?: boolean };

/**
 * Records a stage decision for a radio or podcast room on the server, which owns who hosts and who may publish.
 * Never throws: `reason` is "unavailable" when the server could not be reached.
 */
export async function stageAction(
  action: StageAction,
  room: string,
  extra: { kind?: "guest" | "call_in"; requestId?: string; identity?: string } = {},
): Promise<StageResult> {
  try {
    const { data, error } = await supabase.functions.invoke("live-stage", { body: { action, room, ...extra } });
    if (error) {
      const body = await (error as { context?: Response }).context?.json?.().catch(() => null);
      return { ok: false, reason: typeof body?.reason === "string" ? body.reason : "unavailable" };
    }
    return { ok: data?.ok === true, reason: data?.reason, applied: data?.applied };
  } catch {
    return { ok: false, reason: "unavailable" };
  }
}
