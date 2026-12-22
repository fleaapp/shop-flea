// Recipient identity is fixed; access is independently checked against user_roles.
export const ADMIN_RECIPIENT_ID = '6469796f-8221-4f54-9c1b-8d3f199049b7';
export const ADMIN_BACKUP_EMAIL = 'shop.flea.au@gmail.com';
export function isAdminPushPath(path: unknown): path is string {
  return typeof path === 'string' && (/^\/admin(?:\/|\?|$)/.test(path) || /^\/seller\/[0-9a-f-]{36}$/i.test(path));
}
export function adminSignupIdentity(username: string | null | undefined, userId: string) {
  const handle = username?.replace(/^@+/, '');
  const chosen = Boolean(handle && !/^user_([0-9]+|[0-9a-f]{8})$/.test(handle));
  return {
    username: chosen ? `@${handle}` : 'A new user',
    message: chosen ? `@${handle} joined Flea.` : 'A new account has joined Flea.',
    path: `/seller/${userId}`,
  };
}
export function adminAlertPath(kind: string): string {
  switch (kind) {
    case 'signup': return '/admin/users';
    case 'contact': return '/admin?section=contact';
    case 'support': return '/admin?section=support';
    case 'dispute': return '/admin/refunds';
    default: return '/admin';
  }
}
