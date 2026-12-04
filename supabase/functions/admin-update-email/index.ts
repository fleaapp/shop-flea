import { createClient } from 'npm:@supabase/supabase-js@2';
import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { requireAdmin } from '../_shared/auth.ts';
import { ADMIN_RECIPIENT_ID, ADMIN_BACKUP_EMAIL } from '../_shared/adminAlerts.ts';

// Only the configured admin account and mailbox can be changed by this operation.
Deno.serve(async req => {
  const reply = (status: number, data: Record<string, unknown>) => new Response(JSON.stringify(data), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return reply(405, { error: 'Method not allowed' });
  const gate = await requireAdmin(req);
  if (!gate.ok) return reply(gate.status, { error: gate.error });
  const body = await req.json().catch(() => null);
  if (!body || Object.keys(body).length !== 1 || body.confirm !== true) return reply(400, { error: 'Confirmation required' });
  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) return reply(503, { error: 'Account service unavailable' });
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: role, error: roleError } = await db.from('user_roles').select('role').eq('user_id', ADMIN_RECIPIENT_ID).eq('role', 'admin').maybeSingle();
  if (roleError || !role) return reply(403, { error: 'Admin account unavailable' });
  const { data: updated, error } = await db.auth.admin.updateUserById(ADMIN_RECIPIENT_ID, { email: ADMIN_BACKUP_EMAIL, email_confirm: true });
  if (error || updated.user?.email !== ADMIN_BACKUP_EMAIL) return reply(409, { error: 'Email could not be changed' });
  const { data: profile, error: profileError } = await db.from('profiles').update({ email: ADMIN_BACKUP_EMAIL }).eq('user_id', ADMIN_RECIPIENT_ID).select('user_id,email').single();
  if (profileError || profile.email !== ADMIN_BACKUP_EMAIL) return reply(503, { error: 'Profile email needs retry' });
  return reply(200, { updated: true, email: ADMIN_BACKUP_EMAIL });
});