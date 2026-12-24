import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

// Exercise the actual client helper without initializing browser auth storage.
const source = readFileSync('src/utils/fetchSellerProfiles.ts', 'utf8');
const start = source.indexOf('export const SELLER_INACTIVE_MS');
const end = source.indexOf('export interface FetchSellerProfilesResult');
const helper = source.slice(start, end).replaceAll('export ', '')
  .replace('lastSignInAt?: string | null', 'lastSignInAt').replace('): boolean =>', ') =>');
const now = Date.parse('2026-12-24T12:00:00Z');
const inactive: (date: string | null) => boolean = runInNewContext(`${helper}; isSellerInactive`, {
  Date: class extends Date { static now() { return now; } },
});

test('seller last seen 20 days ago remains active', () => {
  expect(inactive(new Date(now - 20 * 86_400_000).toISOString())).toBe(false);
});
test('seller stays active at exactly 30 days, then becomes inactive', () => {
  expect(inactive(new Date(now - 30 * 86_400_000).toISOString())).toBe(false);
  expect(inactive(new Date(now - 30 * 86_400_000 - 1).toISOString())).toBe(true);
});
test('missing or invalid activity dates do not mark a seller inactive', () => {
  expect(inactive(null)).toBe(false);
  expect(inactive('invalid')).toBe(false);
});