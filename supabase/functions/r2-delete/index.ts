import { AwsClient } from "https://esm.sh/aws4fetch@1.0.20";
import { authorizeR2Key, requireR2User } from "../_shared/r2-access.ts";
import { releaseStorage } from "../_shared/storage-allowance.ts";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version',
};

const BUCKET = 'wheuat-media';

function getClient() {
  const accessKeyId = Deno.env.get('R2_ACCESS_KEY_ID');
  const secretAccessKey = Deno.env.get('R2_SECRET_ACCESS_KEY');
  const accountId = Deno.env.get('R2_ACCOUNT_ID');
  if (!accessKeyId || !secretAccessKey || !accountId) throw new Error('R2 credentials not configured');
  const r2Url = `https://${accountId}.r2.cloudflarestorage.com`;
  const client = new AwsClient({ accessKeyId, secretAccessKey, service: 's3', region: 'auto' });
  return { client, r2Url };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    // Only a verified signed-in account may delete, and only files it owns.
    const user = await requireR2User(req, corsHeaders);
    if (user instanceof Response) return user;
    const body = await req.json().catch(() => null);
    const access = await authorizeR2Key('delete', body?.key, user, corsHeaders);
    if (access instanceof Response) return access;
    const key = access.key;
    const { client, r2Url } = getClient();

    const requestUrl = `${r2Url}/${BUCKET}/${key}`;
    const r2Response = await client.fetch(requestUrl, { method: 'DELETE' });

    if (!r2Response.ok) {
      const errorText = await r2Response.text();
      console.error('R2 delete error:', r2Response.status, errorText);
      return new Response(JSON.stringify({ success: false, error: `Delete failed: ${r2Response.status}` }), { status: r2Response.status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    }
    await r2Response.text();
    // Space is given back only once R2 itself confirms the object is gone.
    const check = await client.fetch(requestUrl, { method: 'HEAD' });
    await check.body?.cancel();
    if (check.status === 404) await releaseStorage(key);
    else console.error('delete not confirmed by storage', check.status);
    console.log('Delete successful:', key);

    return new Response(JSON.stringify({ success: true, key }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  } catch (error) {
    console.error('Delete error:', error);
    return new Response(JSON.stringify({ success: false, error: error instanceof Error ? error.message : 'Delete failed' }), { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  }
});
