import { AwsClient } from "https://esm.sh/aws4fetch@1.0.20";
import { authorizeR2Key, requireR2User } from "../_shared/r2-access.ts";
import { allowanceResponse, confirmStorage, MAX_SINGLE_PUT_BYTES, reserveStorage, storageEnforcedFor, storedSize } from "../_shared/storage-allowance.ts";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version',
};

const BUCKET = 'wheuat-media';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ success: false, error: 'POST required' }), {
      status: 405,
      headers: { ...corsHeaders, 'Content-Type': 'application/json', 'Allow': 'POST, OPTIONS' },
    });
  }

  try {
    // Only a verified signed-in account may get an upload link, and only for a path it owns.
    const user = await requireR2User(req, corsHeaders);
    if (user instanceof Response) return user;

    const accessKeyId = Deno.env.get('R2_ACCESS_KEY_ID')?.trim();
    const secretAccessKey = Deno.env.get('R2_SECRET_ACCESS_KEY')?.trim();
    const accountId = Deno.env.get('R2_ACCOUNT_ID')?.trim();

    if (!accessKeyId || !secretAccessKey || !accountId) {
      return new Response(JSON.stringify({ success: false, error: 'R2 credentials not configured' }), {
        status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    let body: { key?: unknown; contentType?: unknown; size?: unknown; action?: unknown };
    try {
      body = await req.json();
    } catch {
      return new Response(JSON.stringify({ success: false, error: 'Valid JSON body is required' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    const contentType = typeof body.contentType === 'string' ? body.contentType.trim() : '';
    const access = await authorizeR2Key('presign', body.key, user, corsHeaders);
    if (access instanceof Response) return access;
    const key = access.key;

    const client = new AwsClient({ accessKeyId, secretAccessKey, service: 's3', region: 'auto' });
    const r2Url = `https://${accountId}.r2.cloudflarestorage.com/${BUCKET}/${key}`;

    // After a direct upload: read the stored size from R2 itself and record it.
    if (body.action === 'confirm') {
      const head = await client.fetch(r2Url, { method: 'HEAD' });
      const stored = head.ok ? storedSize(head) : null;
      if (stored === null) {
        return new Response(JSON.stringify({ success: false, error: 'File not found' }), {
          status: 404, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      await confirmStorage(user.userId, key, stored);
      return new Response(JSON.stringify({ success: true, key, size: stored }), {
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // A declared size is signed into the link, so R2 refuses a body of any other length.
    const hasSize = body.size !== undefined && body.size !== null;
    const size = hasSize ? Number(body.size) : null;
    if (hasSize && !(Number.isSafeInteger(size) && size! > 0 && size! <= MAX_SINGLE_PUT_BYTES)) {
      return new Response(JSON.stringify({ success: false, error: 'size must be a whole number of bytes' }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    if (size === null && await storageEnforcedFor(user.userId)) {
      return new Response(JSON.stringify({ success: false, error: 'size is required', code: 'size_required' }), {
        status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    const reservation = await reserveStorage(user.userId, key, size ?? 0, { signed: true });
    if (reservation.refused) return allowanceResponse(reservation, corsHeaders);

    // Create a signed PUT request, valid for exactly one hour (the ledger holds the size for that hour plus a margin).
    const signed = await client.sign(new Request(`${r2Url}?X-Amz-Expires=3600`, {
      method: 'PUT',
      headers: {
        'Content-Type': contentType || 'application/octet-stream',
        ...(size !== null ? { 'Content-Length': String(size) } : {}),
      },
    }), { aws: { signQuery: true, allHeaders: true } });

    const presignedUrl = signed.url;
    console.log('Generated presigned URL for key:', key);

    return new Response(JSON.stringify({ success: true, url: presignedUrl, key }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (error) {
    console.error('Presign error:', error);
    return new Response(JSON.stringify({ success: false, error: error instanceof Error ? error.message : 'Presign failed' }), {
      status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
