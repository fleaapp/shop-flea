import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { z } from 'npm:zod@3';
import { authenticateCronRequest } from '../_shared/cron-auth.ts';

Deno.serve(async (req) => {
  const reply = (status: number, body: object) => new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  if (req.method === 'OPTIONS') return reply(200, {});
  if (req.method !== 'POST') return reply(405, {});
  const denied = authenticateCronRequest(req);
  if (denied) return reply(denied.status, { accepted: false });
  if (!z.object({}).strict().safeParse(await req.json().catch(() => null)).success) return reply(400, {});
  const url = Deno.env.get('SUPABASE_URL');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) return reply(503, {});
  const db = createClient(url, key);
  try {
    // Materialize individual deadline events, never a marketing recipient list.
    const { error } = await db.rpc('capture_seller_inactivity_reminders');
    if (error) throw error;
    let cursor: string | undefined;
    let failed = false;
    for (;;) {
      let query = db.from('seller_inactivity_reminders').select('id').is('completed_at', null).or(`lease_until.is.null,lease_until.lt.${new Date().toISOString()}`).order('id').limit(100);
      if (cursor) query = query.gt('id', cursor);
      const { data: events, error: readError } = await query;
      if (readError) throw readError;
      if (!events?.length) break;
      for (const event of events) {
        // Each handler owns one specific seller deadline and one email.
        const response = await fetch(`${url}/functions/v1/seller-inactivity-alert`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
          body: JSON.stringify({ eventId: event.id }),
        });
        if (!response.ok) failed = true;
      }
      cursor = events[events.length - 1].id;
    }
    return reply(failed ? 503 : 200, { accepted: !failed });
  } catch (_) { return reply(503, { accepted: false }); }
});
