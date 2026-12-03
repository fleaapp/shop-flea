import { corsHeaders } from 'npm:@supabase/supabase-js@2/cors';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { requireAdmin } from '../_shared/auth.ts';
import { rejectUntrustedOrigin } from '../_shared/cors.ts';
Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
  const blocked = rejectUntrustedOrigin(req);
  if (blocked) return blocked;
  const gate = await requireAdmin(req);
  if (!gate.ok) return reply({ error: gate.error }, gate.status);
  const url = Deno.env.get('SUPABASE_URL'); const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) return reply({ error: 'Unavailable.' }, 503);
  const db = createClient(url, key);
  const since = new Date(Date.now() - 24 * 60 * 60_000).toISOString();
  const [signups, orders, listings, activity, push, unread] = await Promise.all([
    db.from('profiles').select('user_id', { count: 'exact', head: true }).gte('created_at', since),
    db.from('orders').select('id', { count: 'exact', head: true }).in('status', ['awaiting','shipped']),
    db.from('listings').select('id', { count: 'exact', head: true }).eq('status','active'),
    db.from('admin_activity').select('id,kind,title,message,path,created_at').order('created_at', { ascending: false }).limit(30),
    db.from('push_subscriptions').select('platform').eq('user_id',gate.userId),
    db.from('notifications').select('id', { count: 'exact', head: true }).eq('user_id',gate.userId).like('type','admin_%').eq('is_read',false),
  ]);
  if ([signups,orders,listings,activity,push,unread].some(r => r.error)) return reply({ error: 'Could not load admin overview.' }, 500);
  return reply({ signups24h: signups.count ?? 0, activeOrders: orders.count ?? 0, activeListings: listings.count ?? 0, activity: activity.data, pushPlatforms: push.data?.map(p => p.platform) ?? [], unread: unread.count ?? 0 });
});
