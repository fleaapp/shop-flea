import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { z } from 'npm:zod@3';
import { ADMIN_RECIPIENT_ID, ADMIN_BACKUP_EMAIL, adminSignupIdentity } from '../_shared/adminAlerts.ts';
import { sendTransactionalEmail } from '../_shared/sendTransactionalEmail.ts';

const Wake = z.object({ eventId: z.string().uuid(), wakeToken: z.string().uuid() }).strict();
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  const reply = (status: number) => new Response(JSON.stringify({ accepted: status === 200 }), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  if (req.method !== 'POST') return reply(405);
  const parsed = Wake.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return reply(401);
  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) return reply(503);
  const db = createClient(url, key);
  // A one-event, random server-issued capability wakes only a persisted event.
  // It cannot choose content/recipients, read private data, or claim other work.
  const { data: proof, error: proofError } = await db.from('admin_activity').select('id').eq('id', parsed.data.eventId).eq('wake_token', parsed.data.wakeToken).maybeSingle();
  if (proofError || !proof) return reply(401);
  const { data: role, error: roleError } = await db.from('user_roles').select('id').eq('user_id', ADMIN_RECIPIENT_ID).eq('role', 'admin').maybeSingle();
  if (roleError || !role) return reply(403);
  const lease = crypto.randomUUID();
  const { data: events, error: claimError } = await db.rpc('claim_admin_alert', { p_event: parsed.data.eventId, p_token: parsed.data.wakeToken, p_lease: lease });
  if (claimError) return reply(503);
  const event = events?.[0];
  if (!event) return reply(200);
  const update = async (patch: Record<string, unknown>) => {
    const { error } = await db.from('admin_activity').update(patch).eq('id', event.id).eq('lease_id', lease);
    if (error) throw error;
  };
  try {
    let signup: ReturnType<typeof adminSignupIdentity> | undefined;
    if (event.kind === 'signup') {
      const { data: profile, error: profileError } = await db.from('profiles').select('username').eq('user_id', event.source_id).maybeSingle();
      if (profileError) throw profileError;
      signup = adminSignupIdentity(profile?.username, event.source_id);
      event.message = signup.message;
      event.path = signup.path;
      await update({ message: event.message, path: event.path });
    }
    const { error } = await db.from('notifications').insert({ id: event.id, user_id: ADMIN_RECIPIENT_ID, type: `admin_${event.kind}`, title: event.title, message: event.message, related_user_id: signup ? event.source_id : null, is_read: false, delivery_key: `admin:${event.event_key}` });
    if (error && error.code !== '23505') throw error;
    if (!event.push_sent_at) {
      const response = await fetch(`${url}/functions/v1/send-push-notification`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({ user_id: ADMIN_RECIPIENT_ID, notification: { type: `admin_${event.kind}`, title: event.title, message: event.message, path: event.path } }),
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result || (result.total > 0 && result.sent === 0)) throw new Error('Push delivery unavailable');
      // No registered device is not a delivery failure: the activity remains in-app.
      await update({ push_sent_at: new Date().toISOString() });
    }
    if (event.kind === 'signup' && !event.email_sent_at) {
      const sent = await sendTransactionalEmail({ supabaseUrl: url, serviceKey: key, templateName: 'admin-signup', recipientEmail: ADMIN_BACKUP_EMAIL, idempotencyKey: `admin-signup:${event.id}`, templateData: { username: signup?.username, profilePath: event.path } });
      if (!sent.ok) throw new Error('Email delivery unavailable');
      await update({ email_sent_at: new Date().toISOString() });
    }
    await update({ completed_at: new Date().toISOString(), lease_until: null, last_error: null });
    return reply(200);
  } catch (_) {
    await update({ last_error: 'Delivery will retry.', lease_until: new Date(Date.now() + 5 * 60_000).toISOString() }).catch(() => undefined);
    return reply(503);
  }
});
