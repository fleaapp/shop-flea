import { expect, test } from 'bun:test';
import { ADMIN_BACKUP_EMAIL, adminSignupIdentity, isAdminPushPath as serverPath } from './adminAlerts';
import { adminNotificationPath, isAdminPushPath as clientPath } from '../../../src/lib/adminNotifications';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

test('admin account mailbox matches Sarah’s requested address', () => {
  expect(ADMIN_BACKUP_EMAIL).toBe('shop.flea.au@gmail.com');
});

test('chosen usernames are preserved, including numbers, and link to their profile', () => {
  expect(adminSignupIdentity('@alex123', 'profile-id')).toEqual({ username: '@alex123', message: '@alex123 joined Flea.', path: '/seller/profile-id' });
});

test('generated signup handles are never displayed as usernames', () => {
  for (const handle of ['@user_1797611487635', '@user_fcd3f27a', null]) {
    expect(adminSignupIdentity(handle, 'profile-id').message).toBe('A new account has joined Flea.');
  }
});

test('signup alert navigation opens the linked profile and other admin destinations remain unchanged', () => {
  expect(adminNotificationPath('admin_signup', 'profile-id')).toBe('/seller/profile-id');
  expect(adminNotificationPath('admin_signup')).toBe('/admin/users');
  expect(adminNotificationPath('admin_support', 'profile-id')).toBe('/admin?section=support');
});

test('native and server push accept local profiles but reject external destinations', () => {
  for (const check of [serverPath, clientPath]) {
    expect(check('/seller/6469796f-8221-4f54-9c1b-8d3f199049b7')).toBe(true);
    expect(check('https://attacker.example/profile')).toBe(false);
    expect(check('//attacker.example')).toBe(false);
  }
});

test('browser push click opens the user profile', async () => {
  const handlers: Record<string, (event: any) => void> = {};
  let opened: string | undefined;
  let pending: Promise<void> | undefined;
  runInNewContext(readFileSync('public/push-sw.js', 'utf8'), {
    console: { log() {} }, URLSearchParams,
    self: { addEventListener: (name: string, handler: any) => { handlers[name] = handler; }, location: { origin: 'https://app.finditonflea.com' } },
    clients: { matchAll: async () => [], openWindow: async (url: string) => { opened = url; } },
  });
  const path = '/seller/6469796f-8221-4f54-9c1b-8d3f199049b7';
  handlers.notificationclick({ notification: { close() {}, data: { type: 'admin_signup', path } }, waitUntil: (promise: Promise<void>) => { pending = promise; } });
  await pending;
  expect(opened).toBe(path);
});