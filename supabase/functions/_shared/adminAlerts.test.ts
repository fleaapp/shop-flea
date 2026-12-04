import { expect, test } from 'bun:test';
import { ADMIN_BACKUP_EMAIL } from './adminAlerts';

test('admin account mailbox matches Sarah’s requested address', () => {
  expect(ADMIN_BACKUP_EMAIL).toBe('shop.flea.au@gmail.com');
});