# Launch safeguards
- [x] Apply 30-day seller inactivity to eligibility, feed and public markers; three boundary tests and live marker test passed, 39 seller markers matched, and a reactivated seller profile passed browser check. Build OK; real checkout not exercised.

- [x] Apply scanner fixes for admin authentication, safe CSV exports, private logging and caller-bound notification/error endpoints; nine functions deployed, 13 regression checks passed, signed-in admin export and three seller profiles verified. Public seller permissions unchanged. Signup provider lookup retains necessary minimal disclosure and existing limits; device check now limits requests and omits financial details. Physical push/account-switch and real signup/email delivery remain unverified.

- [x] Restore legacy seller-profile reads with day-rounded dates and preserve exact 10-day availability for current clients; 3 live regression tests passed and 3 signed-in seller screens verified at desktop/mobile widths. Physical iPhone not tested.

- [x] Make refunds item-specific and protect shipped bundle items.
- [x] Validate return tracking, require Flea delivery review, and retry approved failed refunds.
- [x] Keep disputed refund funds held and align seller response deadlines.
- [x] Recover paid checkouts when order creation fails using private quotes and settlement claims.
- [x] Match seller dashboard protected-balance calculations to payout calculations.
- [x] Implement real block/unblock management and server-side scam-payment filtering.
- [x] Run 12 focused tests; check changed functions; deploy safeguards; verify signed-in block/unblock readback and desktop/mobile screens.
- [x] Add leased payment-event processing, deduplicated alerts and buyer bank-dispute notices.
- [x] Require carrier evidence and shipping permits; reject forged background-tool credentials.
- [x] Remove automatic return-postage coverage promise and clarify existing fee disclosure; reimbursement remains a separate manual review, not an automated payment.
- [x] Hide precise public activity timestamps while preserving the shared 10-day inactivity rule.
- [x] Apply shared popup punctuation/provider wording and replace admin long dashes.
- [x] Distinguish initial loading from empty screens and add retry states; signed-in Wishlist, Alerts, seller and listing retry flows verified.
- [x] Pass 15 focused tests, check payment/tracking/thumbnail functions, deploy five updated functions, and verify live privacy/forged-token/shipping denial checks. Email functions deployed and denied forged callers; full local email typecheck unavailable because the managed email package is absent locally.
- [ ] Verify real checkout, return refunds, payout eligibility and iPhone behavior end-to-end. Blocker: no safe payment/carrier test transaction or iPhone in this sandbox; no real money was moved for testing.
# Mobile admin
- [x] Change the existing admin login email and verify auth/profile/role readback; existing user identity and protected admin role preserved.
- [x] Repair email sending authorization; fresh password reset submitted through mobile login UI and recorded as sent to the new admin mailbox. Inbox arrival requires mailbox access.
- [x] Grant the existing @admin account a protected admin role and remove client identity shortcuts.
- [x] Simplify mobile admin with summary, activity, app toggle, and notification activation.
- [x] Wire signup, contact, support and dispute activity to leased outside-app push and signup email backup; deployed five functions.
- [x] Verify @admin login landing, app toggle, signup activity and support readback at mobile/desktop widths; ordinary user denied admin; 10 live permission/routing tests passed.
- [ ] Confirm physical iPhone lock-screen delivery and signup email arrival. Blocker: no physical device or mailbox access; signup email is queued, not confirmed delivered.

# Admin notification identity
- [x] Clarify seller ID alerts and add matching email delivery; five delivery/rate-limit/retry tests passed, build OK, webhook and email sender deployed. No notices resent to existing sellers; physical push and mailbox arrival not tested.
- [x] Wait for chosen signup usernames, repair existing activity, and link in-app, push and email alerts to profiles.
- [x] Six regression tests passed; actual dashboard and mobile Alerts navigation opened the linked profile. Physical push and email arrival remain covered by the existing device/mailbox blocker.

# Seller inactivity deadline reminders
- [x] Add one operational notification and email per seller inactivity cycle, due at day 28; cancel on return, no live listings, or unavailable account.
- [x] Deploy single-event delivery and hourly deadline capture; nine timing/retry tests passed, managed callback returned 200, forged callers denied, private grants checked, and sample Alerts link opened own profile. Build OK and review clean. No sellers were in the reminder window during verification, so actual phone/email arrival remains untested.
