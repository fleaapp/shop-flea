export const DAY_MS = 86_400_000;
export function inactivityReminderEligible(profile: { last_sign_in_at: string | null; status: string | null; pause_selling: boolean | null }, cycle: string, hasLiveListing: boolean, now = Date.now()): boolean {
  const last = Date.parse(profile.last_sign_in_at ?? '');
  const age = now - last;
  return Number.isFinite(last) && last === Date.parse(cycle) && age >= 28 * DAY_MS && age < 30 * DAY_MS && hasLiveListing && !profile.pause_selling && !['blocked', 'deleted', 'removed'].includes(profile.status ?? 'active');
}
export function inactivityReminderMessage(inactiveAt: string): string {
  const deadline = new Date(inactiveAt).toLocaleString('en-AU', { timeZone: 'Australia/Sydney', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
  return `🕰️ Your listings will become inactive on ${deadline}, after 30 days away. Open Flea before then to keep them available for buyers.`;
}
export async function deliverInactivityReminder(args: {
  state: { notification_sent_at?: string | null; push_sent_at?: string | null; email_sent_at?: string | null };
  notify: () => Promise<void>; push: () => Promise<void>; email: () => Promise<void>;
  save: (field: 'notification_sent_at' | 'push_sent_at' | 'email_sent_at') => Promise<void>;
}) {
  let failed = false;
  for (const [field, send] of [['notification_sent_at', args.notify], ['push_sent_at', args.push], ['email_sent_at', args.email]] as const) {
    if (!args.state[field]) {
      try { await send(); await args.save(field); }
      catch (_) { failed = true; }
    }
  }
  if (failed) throw new Error('Reminder delivery unavailable');
}
