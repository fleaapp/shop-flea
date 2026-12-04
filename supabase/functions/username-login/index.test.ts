import { test, expect } from 'bun:test';

const url = process.env.VITE_SUPABASE_URL;
const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;

async function login(username: string, password: string) {
  if (!url || !key) throw new Error('Project connection required');
  return fetch(`${url}/functions/v1/username-login`, {
    method: 'POST',
    headers: { apikey: key, 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password }),
  });
}

test('incorrect admin password is a handled rejection and never grants a session', async () => {
  const response = await login('@admin', `invalid-test-${crypto.randomUUID()}`);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ error: 'invalid_credentials' });
});

test('unknown username has the same private rejection without a session', async () => {
  const response = await login(`test_${crypto.randomUUID().replaceAll('-', '').slice(0, 24)}`, 'invalid-test-password');
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ error: 'invalid_credentials' });
});