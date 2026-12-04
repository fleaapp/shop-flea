import { expect, test } from 'bun:test';
import { authorizeEmailWorker } from './authorization';

test('accepts the exact runtime credential', async () => {
  expect(await authorizeEmailWorker('Bearer runtime-test', 'runtime-test', async () => false)).toBe(true);
});
test('accepts alternate scheduling credentials only after server verification', async () => {
  expect(await authorizeEmailWorker('Bearer scheduling-test', 'runtime-test', async token => token === 'scheduling-test')).toBe(true);
});
test('rejects forged service-role claims when the server rejects the token', async () => {
  expect(await authorizeEmailWorker('Bearer header.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.fake', 'runtime-test', async () => false)).toBe(false);
});
test('fails closed without a credential or when verification is unavailable', async () => {
  expect(await authorizeEmailWorker(null, 'runtime-test', async () => true)).toBe(false);
  expect(await authorizeEmailWorker('Bearer other', 'runtime-test', async () => { throw Error('offline'); })).toBe(false);
});