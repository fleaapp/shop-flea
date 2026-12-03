import { test, expect } from 'bun:test';
import { readFileSync } from 'node:fs';
import { ADMIN_RECIPIENT_ID, adminAlertPath } from './adminAlerts';
import { adminNotificationPath } from '../../../src/lib/adminNotifications';

const url = process.env.VITE_SUPABASE_URL;
const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
const sessionFile = process.env.FLEA_TEST_SESSION_FILE;
const token = sessionFile ? JSON.parse(readFileSync(sessionFile,'utf8')).session.access_token : undefined;
async function request(path: string, body?: unknown, bearer = token ?? key) {
  if (!url || !key) throw new Error('Project connection required');
  return fetch(`${url}/${path}`, { method: body ? 'POST' : 'GET', headers: { apikey:key, Authorization:`Bearer ${bearer}`, 'Content-Type':'application/json' }, ...(body ? { body:JSON.stringify(body) } : {}) });
}
test('existing @admin account has protected admin access', async () => {
  const res = await request(`rest/v1/user_roles?user_id=eq.${ADMIN_RECIPIENT_ID}&role=eq.admin&select=user_id,role`);
  expect(res.status).toBe(200);
  expect(await res.json()).toContainEqual({user_id:'6469796f-8221-4f54-9c1b-8d3f199049b7',role:'admin'});
});
test('verified @admin can load dashboard activity',async () => {
  const res = await request('functions/v1/admin-overview',{});
  expect(res.status).toBe(200);
  expect(Array.isArray((await res.json()).activity)).toBe(true);
});
test('unsigned caller cannot access admin overview',async () => {
  const res = await request('functions/v1/admin-overview',{},key);
  expect([401,403]).toContain(res.status);
});
test('ordinary clients cannot read event wake capabilities',async () => {
  const res = await request('rest/v1/admin_activity?select=wake_token');
  expect(res.status).toBe(403);
});
test('guessed event wake cannot send admin alerts', async () => {
  const res = await request('functions/v1/process-admin-alerts',{eventId:crypto.randomUUID(),wakeToken:crypto.randomUUID()},key);
  expect(res.status).toBe(401);
});
test('client cannot select admin notification recipient or text', async () => {
  const res = await request('functions/v1/process-admin-alerts',{eventId:crypto.randomUUID(),wakeToken:crypto.randomUUID(),user_id:ADMIN_RECIPIENT_ID,message:'forged'},key);
  expect(res.status).toBe(401);
});
for (const [kind,path] of [['signup','/admin/users'],['contact','/admin?section=contact'],['support','/admin?section=support'],['dispute','/admin/refunds']]) {
  test(`${kind} alerts open the correct admin view`,() => { expect(adminAlertPath(kind)).toBe(path); expect(adminNotificationPath(`admin_${kind}`)).toBe(path); });
}
