import { AwsClient } from "https://esm.sh/aws4fetch@1.0.20";
import { createClient } from "npm:@supabase/supabase-js@2";
import { authenticateCronRequest } from "../_shared/cron-auth.ts";
import { isServiceCaller } from "../_shared/service-caller.ts";
import { storedSize } from "../_shared/storage-allowance.ts";

// Settles upload holds that were never confirmed. For each ledger row whose upload links can no longer be used
// (the database decides which, including an in-flight margin), R2 is asked what is really stored:
//   a stated size  -> the row is confirmed at that size
//   a clear 404    -> the hold is released
//   anything else  -> nothing changes and the row is tried again next run (a failure never frees space)
// Called by the managed scheduler (or a service credential). Returns counts only, never object names.
const BUCKET = "wheuat-media";

Deno.serve(async (req) => {
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (req.method !== "POST" || !key) return new Response("Unauthorized", { status: 401 });
  if (authenticateCronRequest(req) !== null && !(await isServiceCaller(req))) return new Response("Unauthorized", { status: 401 });
  const accessKeyId = Deno.env.get("R2_ACCESS_KEY_ID")?.trim();
  const secretAccessKey = Deno.env.get("R2_SECRET_ACCESS_KEY")?.trim();
  const accountId = Deno.env.get("R2_ACCOUNT_ID")?.trim();
  if (!accessKeyId || !secretAccessKey || !accountId) return new Response("Unavailable", { status: 503 });
  const db = createClient(Deno.env.get("SUPABASE_URL")!, key, { auth: { persistSession: false } });
  const r2 = new AwsClient({ accessKeyId, secretAccessKey, service: "s3", region: "auto" });

  const due = await db.rpc("yaj_storage_reconcile_due", { p_limit: 50 });
  if (due.error) return new Response("Unavailable", { status: 503 });
  let confirmed = 0, released = 0, skipped = 0, failed = 0;
  for (const row of (due.data ?? []) as Array<{ object_key: string }>) {
    try {
      const path = row.object_key.split("/").map(encodeURIComponent).join("/");
      const head = await r2.fetch(`https://${accountId}.r2.cloudflarestorage.com/${BUCKET}/${path}`, { method: "HEAD" });
      await head.body?.cancel();
      const size = head.ok ? storedSize(head) : null;
      if (size === null && head.status !== 404) { skipped++; continue; }
      const res = await db.rpc("yaj_storage_reconcile_apply", { p_key: row.object_key, p_found: size !== null, p_bytes: size });
      if (res.error) throw res.error;
      if (res.data === "confirmed") confirmed++;
      else if (res.data === "released") released++;
      else skipped++;
    } catch {
      failed++;
    }
  }
  return Response.json({ due: (due.data ?? []).length, confirmed, released, skipped, failed }, { status: failed ? 503 : 200 });
});
