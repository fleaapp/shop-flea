import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { z } from 'npm:zod@3';
import { matchesServiceCredential } from '../_shared/internalAuth.ts';
import { sendTransactionalEmail } from '../_shared/sendTransactionalEmail.ts';
import { deliverInactivityReminder, inactivityReminderEligible, inactivityReminderMessage } from '../_shared/sellerInactivityReminder.ts';

Deno.serve(async (req) => {
  const reply = (status: number) => new Response(JSON.stringify({ accepted: status === 200 }), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  if (req.method === 'OPTIONS') return reply(200);
  if (req.method !== 'POST') return reply(405);
  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) return reply(503);
  if (!matchesServiceCredential(req.headers.get('Authorization'), key)) return reply(403);
  const parsed = z.object({ eventId: z.string().uuid() }).strict().safeParse(await req.json().catch(() => null));
  if (!parsed.success) return reply(400);
  const db = createClient(url, key);
  const lease = crypto.randomUUID();
  const { data: events, error } = await db.rpc('claim_seller_inactivity_reminder', { p_event: parsed.data.eventId, p_lease: lease });
  if (error) return reply(503);
  const event = events?.[0];
  if (!event) return reply(200);
  const update = async (patch: Record<string, unknown>) => {
    const { error } = await db.from('seller_inactivity_reminders').update(patch).eq('id', event.id).eq('lease_id', lease);
    if (error) throw error;
  };
  try {
    const eligible = async () => {
      const { data: profile, error: profileError } = await db.from('profiles').select('last_sign_in_at,status,pause_selling').eq('user_id', event.user_id).maybeSingle();
      const { data: listings, error: listingError } = await db.from('listings').select('id').eq('user_id', event.user_id).eq('status', 'active').is('seller_hidden_at', null).is('admin_removed_at', null).limit(1);
      if (profileError || listingError) throw profileError || listingError;
      return !!profile && inactivityReminderEligible(profile, event.last_sign_in_at, !!listings?.length);
    };
    if (!await eligible()) { await update({ completed_at: new Date().toISOString(), lease_until: null }); return reply(200); }
    const message = inactivityReminderMessage(event.inactive_at);
    const title = 'Keep your listings available.';
    await deliverInactivityReminder({ state: event,
      notify: async () => {
        const { error } = await db.from('notifications').insert({ id: event.id, user_id: event.user_id, type: 'seller_inactivity_reminder', title, message, related_user_id: event.user_id, is_read: false, delivery_key: `seller-inactivity:${event.id}` });
        if (error && error.code !== '23505') throw error;
      },
      push: async () => {
        if (!await eligible()) return;
        const response = await fetch(`${url}/functions/v1/send-push-notification`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` }, body: JSON.stringify({ user_id: event.user_id, notification: { type: 'seller_inactivity_reminder', title, message } }) });
        const result = await response.json().catch(() => null);
        if (!response.ok || !result || (result.total > 0 && result.sent === 0)) throw new Error('Push unavailable');
      },
      email: async () => {
        if (!await eligible()) return;
        const { data, error } = await db.auth.admin.getUserById(event.user_id);
        if (error) throw error;
        // Only send to confirmed account email addresses; suppression stays enforced by the sender.
        if (!data.user?.email || !data.user.email_confirmed_at) return;
        const sent = await sendTransactionalEmail({ supabaseUrl: url, serviceKey: key, templateName: 'seller-inactivity-reminder', recipientEmail: data.user.email, idempotencyKey: `seller-inactivity:${event.id}`, templateData: { message } });
        if (!sent.ok) throw new Error('Email unavailable');
      },
      save: async (field) => update({ [field]: new Date().toISOString() }),
    });
    await update({ completed_at: new Date().toISOString(), lease_until: null });
    return reply(200);
  } catch (_) {
    await update({ lease_until: new Date(Date.now() + 5 * 60_000).toISOString() }).catch(() => undefined);
    return reply(503);
  }
});
