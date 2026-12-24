import { expect, test } from 'bun:test';
import { deliverSellerVerificationAlert, sellerVerificationAlert } from './sellerVerificationAlert';

test('an ID requirement selects the ID email, but other verification does not', () => {
  expect(sellerVerificationAlert({ requirements: { past_due: ['individual.verification.document'] } }).needsId).toBe(true);
  expect(sellerVerificationAlert({ requirements: { currently_due: ['individual.verification.additional_document'] } }).needsId).toBe(true);
  expect(sellerVerificationAlert({ requirements: { currently_due: ['external_account'] } }).needsId).toBe(false);
});

test('ID event sends both alert and email', async () => {
  const sent: string[] = [];
  await deliverSellerVerificationAlert({ recentDeliveryKeys: [], deliveryKey: 'event:1', needsId: true,
    notify: async () => { sent.push('alert'); }, email: async () => { sent.push('email'); } });
  expect(sent).toEqual(['alert', 'email']);
});

test('other updates within the rate limit do not send duplicates', async () => {
  const sent: string[] = [];
  await deliverSellerVerificationAlert({ recentDeliveryKeys: ['event:old'], deliveryKey: 'event:new', needsId: true,
    notify: async () => { sent.push('alert'); }, email: async () => { sent.push('email'); } });
  expect(sent).toEqual([]);
});

test('failed email remains retryable after the notification was saved', async () => {
  const args = { recentDeliveryKeys: ['event:1'], deliveryKey: 'event:1', needsId: true,
    notify: async () => {}, email: async () => { throw new Error('email unavailable'); } };
  await expect(deliverSellerVerificationAlert(args)).rejects.toThrow('email unavailable');
  let emails = 0;
  await deliverSellerVerificationAlert({ ...args, email: async () => { emails++; } });
  expect(emails).toBe(1);
});

test('non-ID verification sends only its alert', async () => {
  let emails = 0;
  await deliverSellerVerificationAlert({ recentDeliveryKeys: [], deliveryKey: 'event:1', needsId: false,
    notify: async () => {}, email: async () => { emails++; } });
  expect(emails).toBe(0);
});