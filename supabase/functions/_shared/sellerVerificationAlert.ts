export function sellerVerificationAlert(account: {
  requirements?: { currently_due?: string[]; past_due?: string[] } | null;
}) {
  const needsId = [...(account.requirements?.currently_due ?? []), ...(account.requirements?.past_due ?? [])]
    .some((field) => field.includes('verification.document') || field.includes('verification.additional_document'));
  return {
    needsId,
    title: needsId ? 'Upload your ID to receive payouts.' : 'Complete verification to receive payouts.',
    message: needsId
      ? '⚠️ Your payouts are paused because your identity could not be verified. Open your seller dashboard in Flea and upload a clear photo of your ID. Check that your name and date of birth match your ID.'
      : '⚠️ Your payouts are paused. Open your seller dashboard in Flea to review and complete the outstanding verification steps.',
  };
}

// Retries of the same webhook must finish email delivery even if the alert
// was already inserted. Other account updates retain the 24-hour limit.
export async function deliverSellerVerificationAlert(args: {
  recentDeliveryKeys: Array<string | null>;
  deliveryKey: string;
  needsId: boolean;
  notify: () => Promise<void>;
  email: () => Promise<void>;
}) {
  if (args.recentDeliveryKeys.length && !args.recentDeliveryKeys.includes(args.deliveryKey)) return;
  await args.notify();
  if (args.needsId) await args.email();
}