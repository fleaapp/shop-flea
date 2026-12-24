import { expect, test } from 'bun:test';
import { DAY_MS, deliverInactivityReminder, inactivityReminderEligible } from './sellerInactivityReminder';

const now = Date.parse('2026-12-24T12:00:00Z');
const cycle = (days: number) => new Date(now - days * DAY_MS).toISOString();
const profile = (days: number) => ({ last_sign_in_at: cycle(days), status: 'active', pause_selling: false });

test('reminder starts exactly 48 hours before the 30-day deadline, never before', () => {
  expect(inactivityReminderEligible(profile(28), cycle(28), true, now - 1)).toBe(false);
  expect(inactivityReminderEligible(profile(28), cycle(28), true, now)).toBe(true);
  expect(inactivityReminderEligible(profile(29), cycle(29), true, now)).toBe(true);
  expect(inactivityReminderEligible(profile(30), cycle(30), true, now)).toBe(false);
});
test('returning to Flea cancels the old deadline, and a later inactivity cycle qualifies', () => {
  expect(inactivityReminderEligible(profile(0), cycle(28), true, now)).toBe(false);
  expect(inactivityReminderEligible(profile(28), cycle(28), true, now)).toBe(true);
});
test('no listings, paused, blocked or deleted sellers receive no reminder', () => {
  expect(inactivityReminderEligible(profile(28), cycle(28), false, now)).toBe(false);
  expect(inactivityReminderEligible({ ...profile(28), pause_selling: true }, cycle(28), true, now)).toBe(false);
  for (const status of ['blocked', 'deleted', 'removed']) {
    expect(inactivityReminderEligible({ ...profile(28), status }, cycle(28), true, now)).toBe(false);
  }
  expect(inactivityReminderEligible({ ...profile(28), last_sign_in_at: null }, cycle(28), true, now)).toBe(false);
});
test('each deadline delivers notification, push and one email, with completed channels skipped', async () => {
  const sent: string[] = [];
  const state: Record<string, string> = {};
  const args = { state, notify: async () => { sent.push('notification'); }, push: async () => { sent.push('push'); }, email: async () => { sent.push('email'); }, save: async (field: string) => { state[field] = 'sent'; } };
  await deliverInactivityReminder(args);
  await deliverInactivityReminder(args);
  expect(sent).toEqual(['notification', 'push', 'email']);
});
test('email failure can retry without resending notification or push', async () => {
  const state: Record<string, string> = {};
  const sent: string[] = [];
  const args = { state, notify: async () => { sent.push('notification'); }, push: async () => { sent.push('push'); }, email: async () => { throw new Error('unavailable'); }, save: async (field: string) => { state[field] = 'sent'; } };
  await expect(deliverInactivityReminder(args)).rejects.toThrow('Reminder delivery unavailable');
  await deliverInactivityReminder({ ...args, email: async () => { sent.push('email'); } });
  expect(sent).toEqual(['notification', 'push', 'email']);
});
test('push failure does not prevent the email and only the failed channel retries', async () => {
  const state: Record<string, string> = {};
  const sent: string[] = [];
  const args = { state, notify: async () => { sent.push('notification'); }, push: async () => { throw new Error('device unavailable'); }, email: async () => { sent.push('email'); }, save: async (field: string) => { state[field] = 'sent'; } };
  await expect(deliverInactivityReminder(args)).rejects.toThrow('Reminder delivery unavailable');
  expect(sent).toEqual(['notification', 'email']);
  await deliverInactivityReminder({ ...args, push: async () => { sent.push('push'); } });
  expect(sent).toEqual(['notification', 'email', 'push']);
});