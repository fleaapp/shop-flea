import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { requireAdmin } from '../_shared/auth.ts';
import { rejectUntrustedOrigin } from '../_shared/cors.ts';

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  const blocked = rejectUntrustedOrigin(req);
  if (blocked) return blocked;
  const gate = await requireAdmin(req);
  return new Response(JSON.stringify({ isAdmin: gate.ok }), {
    status: gate.ok ? 200 : gate.status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
});
