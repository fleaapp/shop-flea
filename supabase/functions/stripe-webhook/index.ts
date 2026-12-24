import { refundOrderIds } from "../_shared/refundSafety.ts";
// Stripe webhook handler for payment failures, refunds, disputes.
// Intentionally configured with verify_jwt = false in supabase/config.toml
// because Stripe calls this endpoint directly without a Supabase JWT.
// Authenticity is verified via Stripe's webhook signature instead.

import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import Stripe from "https://esm.sh/stripe@18.5.0";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { logEdgeError } from "../_shared/logError.ts";
import { getUserEmail, sendTransactionalEmail } from "../_shared/sendTransactionalEmail.ts";
import { sellerVerificationAlert, deliverSellerVerificationAlert } from "../_shared/sellerVerificationAlert.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, stripe-signature",
};

const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY") || "", {
  apiVersion: "2025-08-27.basil",
});

const serviceClient = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
  { auth: { persistSession: false, autoRefreshToken: false } }
);

async function sendPush(userId: string, notification: Record<string, unknown>) {
  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    if (!supabaseUrl || !serviceKey) return;
    await fetch(`${supabaseUrl}/functions/v1/send-push-notification`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": `Bearer ${serviceKey}` },
      body: JSON.stringify({ user_id: userId, notification }),
    });
  } catch (e) {
    console.error("[stripe-webhook] push failed", e);
  }
}

async function notify(eventId: string, userId: string, type: string, title: string, message: string, orderId?: string) {
  const { error } = await serviceClient.from("notifications").insert({
    user_id: userId, type, title, message, related_order_id: orderId ?? null,
    delivery_key: `${eventId}:${userId}:${type}:${orderId ?? ''}`,
  });
  if (error?.code === '23505') return;
  if (error) throw error;
  await sendPush(userId, { type, title, message, related_order_id: orderId });
}

// Returns true if a notification of `type` for `userId` was created within the
// last `hours` hours. Used to rate-limit chatty webhook events (e.g. Stripe's
// account.updated fires several times in quick succession during onboarding).
async function wasNotifiedRecently(userId: string, type: string, hours: number): Promise<boolean> {
  try {
    const since = new Date(Date.now() - hours * 3600 * 1000).toISOString();
    const { data, error } = await serviceClient
      .from("notifications")
      .select("id")
      .eq("user_id", userId)
      .eq("type", type)
      .gte("created_at", since)
      .limit(1);
    if (error) {
      console.warn("[stripe-webhook] wasNotifiedRecently query failed", error);
      return false;
    }
    return (data?.length ?? 0) > 0;
  } catch (e) {
    console.warn("[stripe-webhook] wasNotifiedRecently failed", e);
    return false;
  }
}

async function logEvent(event: Stripe.Event, fields: {
  order_id?: string | null;
  buyer_id?: string | null;
  seller_id?: string | null;
  amount?: number | null;
}) {
  try {
    await serviceClient.from("payment_events").insert({
      provider: "stripe",
      event_id: event.id,
      event_type: event.type,
      order_id: fields.order_id ?? null,
      buyer_id: fields.buyer_id ?? null,
      seller_id: fields.seller_id ?? null,
      amount: fields.amount ?? null,
      payload: event as unknown as Record<string, unknown>,
    });
  } catch (e: any) {
    // 23505 = duplicate event id (already processed) — safe to ignore
    if (e?.code !== "23505") console.error("[stripe-webhook] logEvent failed", e);
  }
}

async function findOrdersByCheckoutSession(sessionId: string) {
  const { data } = await serviceClient
    .from("orders")
    .select("id, buyer_id, seller_id, listing_id")
    .eq("checkout_reference", sessionId);
  return data ?? [];
}

async function findOrdersByPaymentIntent(piId: string) {
  const { data: directOrders, error } = await serviceClient.from("orders")
    .select("id,buyer_id,seller_id,listing_id").eq("checkout_reference", piId);
  if (error) throw error;
  if (directOrders?.length) return directOrders;
  // Resolve PI -> checkout session
  try {
    const sessions = await stripe.checkout.sessions.list({ payment_intent: piId, limit: 1 });
    const session = sessions.data[0];
    if (session?.id) return await findOrdersByCheckoutSession(session.id);
  } catch (e) {
    console.error("[stripe-webhook] PI->session lookup failed", e);
  }
  return [];
}

// Recompute a seller's owed balance straight from their connected account and
// mirror it onto the profile. Without this the figure only refreshes when the
// seller happens to open a screen that calls stripe-connect-status, so a
// refund landing after a payout leaves them trading on a stale balance.
async function syncSellerBalance(eventId: string, sellerId: string) {
  if (!sellerId) return;
  try {
    const { data: profile } = await serviceClient
      .from("profiles")
      .select("stripe_account_id, negative_balance_cents, device_ids")
      .eq("user_id", sellerId)
      .maybeSingle();
    const accountId = profile?.stripe_account_id;
    if (!accountId) return;

    const balance = await stripe.balance.retrieve({ stripeAccount: accountId });
    const sumAud = (arr?: Array<{ amount: number; currency: string }>) =>
      (arr ?? [])
        .filter((b) => b.currency === "aud")
        .reduce((s, b) => s + (b.amount || 0), 0);
    const total = sumAud(balance.available) + sumAud(balance.pending);
    const owedCents = total < 0 ? Math.abs(total) : 0;
    const previousOwed = Number(profile?.negative_balance_cents ?? 0);

    await serviceClient
      .from("profiles")
      .update({
        negative_balance_cents: owedCents,
        negative_balance_updated_at: new Date().toISOString(),
      })
      .eq("user_id", sellerId);

    if (owedCents > 0) {
      const deviceIds: string[] = Array.isArray(profile?.device_ids) ? profile.device_ids : [];
      if (deviceIds.length > 0) {
        await serviceClient.from("blocked_devices").upsert(
          deviceIds.map((d) => ({
            device_id: d,
            reason: "negative_balance",
            associated_user_id: sellerId,
            amount_cents: owedCents,
            updated_at: new Date().toISOString(),
          })),
          { onConflict: "device_id" },
        );
      }
      if (previousOwed === 0 && !(await wasNotifiedRecently(sellerId, "payment_action_required", 24))) {
        const amountStr = `$${(owedCents / 100).toFixed(2)}`;
        await notify(eventId,
          sellerId,
          "payment_action_required",
          "Balance owed",
          `⚠️ A refund or dispute left your Flea balance at -${amountStr}. Settle it in your Seller Dashboard to keep buying, listing, and receiving payouts.`,
        );
      }
    }
  } catch (e) {
    console.error("[stripe-webhook] syncSellerBalance failed", e);
  }
}



serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") {
    return new Response("Method not allowed", { status: 405, headers: corsHeaders });
  }

  const sig = req.headers.get("stripe-signature");
  const secret = Deno.env.get("STRIPE_WEBHOOK_SECRET");
  const connectedSecret = Deno.env.get("STRIPE_WEBHOOK_SECRET_CONNECTED");
  const body = await req.text();

  let event: Stripe.Event;
  let verified = false;
  let lastError = "";
  try {
    if (!sig) throw new Error("Missing signature");
    if (!secret && !connectedSecret) throw new Error("Missing webhook secrets");

    if (secret) {
      try {
        event = await stripe.webhooks.constructEventAsync(body, sig, secret);
        verified = true;
      } catch (err: any) {
        lastError = err?.message;
      }
    }

    if (!verified && connectedSecret) {
      try {
        event = await stripe.webhooks.constructEventAsync(body, sig, connectedSecret);
        verified = true;
      } catch (err: any) {
        lastError = err?.message;
      }
    }

    if (!verified) throw new Error(lastError || "Signature verification failed");
  } catch (err: any) {
    console.error("[stripe-webhook] signature verification failed:", err?.message);
    return new Response(`Webhook Error: ${err?.message}`, { status: 400, headers: corsHeaders });
  }

  const leaseId = crypto.randomUUID();
  try {
    const { data: claim, error: claimError } = await serviceClient.rpc('claim_webhook', { p_event_id: event.id, p_lease_id: leaseId });
    if (claimError) throw claimError;
    if (claim === 'completed') return new Response(JSON.stringify({ received: true }), { headers: { ...corsHeaders, 'Content-Type': 'application/json' } });
    if (claim !== 'claimed') return new Response('Event is processing', { status: 503, headers: corsHeaders });
    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded": {
        // Informational only — finalize-checkout already handles success.
        const session = event.data.object as Stripe.Checkout.Session;
        await logEvent(event, { amount: (session.amount_total ?? 0) / 100 });
        break;
      }

      case "checkout.session.async_payment_failed":
      case "checkout.session.expired": {
        const session = event.data.object as Stripe.Checkout.Session;
        const orders = await findOrdersByCheckoutSession(session.id);
        for (const o of orders) {
          await notify(event.id,
            o.buyer_id,
            "payment_failed",
            "Payment failed",
            "💳 Your payment didn't go through. Please try again or contact support.",
            o.id,
          );
        }
        await logEvent(event, {
          order_id: orders[0]?.id ?? null,
          buyer_id: orders[0]?.buyer_id ?? null,
          seller_id: orders[0]?.seller_id ?? null,
          amount: (session.amount_total ?? 0) / 100,
        });
        break;
      }

      case "payment_intent.succeeded": {
        // Informational: the reconcile-orphan-payments job refunds any
        // successful charge that never produced order rows.
        const pi = event.data.object as Stripe.PaymentIntent;
        await logEvent(event, {
          buyer_id: (pi.metadata?.flea_buyer_id as string) ?? null,
          seller_id: (pi.metadata?.flea_seller_id as string) ?? null,
          amount: (pi.amount ?? 0) / 100,
        });
        break;
      }

      case "payment_intent.payment_failed": {

        const pi = event.data.object as Stripe.PaymentIntent;
        const orders = await findOrdersByPaymentIntent(pi.id);
        for (const o of orders) {
          await notify(event.id,
            o.buyer_id,
            "payment_failed",
            "Payment failed",
            `💳 ${pi.last_payment_error?.message ?? "Your card was declined."} Please try again.`,
            o.id,
          );
        }
        await logEvent(event, {
          order_id: orders[0]?.id ?? null,
          buyer_id: orders[0]?.buyer_id ?? null,
          amount: (pi.amount ?? 0) / 100,
        });
        break;
      }

      case "charge.refunded":
      case "refund.created":
      case "refund.updated": {
        const charge = event.data.object as Stripe.Charge | Stripe.Refund;
        const piId = (charge as Stripe.Charge).payment_intent as string ??
                     (charge as Stripe.Refund).payment_intent as string;
        let orders: Array<{ id: string; buyer_id: string; seller_id: string }> = [];
        if (piId) orders = await findOrdersByPaymentIntent(piId) as any;

        const ids = new Set(refundOrderIds(event.type, charge, orders));
        for (const o of orders.filter(o => ids.has(o.id))) {
          const { data: marked, error: markError } = await serviceClient
            .from("orders")
            .update({ status: "refunded", refunded_at: new Date().toISOString(), updated_at: new Date().toISOString() })
            .eq("id", o.id).is("refunded_at", null).select("id");
          if (markError) throw markError;
          if (!marked?.length) continue;
          await notify(event.id, o.buyer_id, "refund_processed", "Refund processed",
            "💸 Your refund has been processed and will appear in your account shortly.", o.id);
          await notify(event.id, o.seller_id, "refund_processed_seller", "Refund issued",
            "A refund was issued for one of your sales. Tap for details.", o.id);
        }
        for (const sellerId of new Set(orders.map((o) => o.seller_id).filter(Boolean))) {
          await syncSellerBalance(event.id, sellerId);
        }
        await logEvent(event, {
          order_id: orders[0]?.id ?? null,
          buyer_id: orders[0]?.buyer_id ?? null,
          seller_id: orders[0]?.seller_id ?? null,
          amount: ((charge as any).amount_refunded ?? (charge as any).amount ?? 0) / 100,
        });
        break;
      }

      case "payout.paid":
      case "payout.failed": {
        const payout = event.data.object as Stripe.Payout;
        const acctId = (event as any).account as string | undefined;
        if (acctId) {
          const { data: profile } = await serviceClient
            .from("profiles")
            .select("user_id")
            .eq("stripe_account_id", acctId)
            .maybeSingle();
          if (profile?.user_id) {
            const amountStr = `$${((payout.amount ?? 0) / 100).toFixed(2)}`;
            if (event.type === "payout.paid") {
              // A successful payout clears any previous failure state.
              await serviceClient
                .from("profiles")
                .update({
                  payout_failure_count: 0,
                  payout_failure_reason: null,
                  payout_failure_at: null,
                  bank_status: "validated",
                })
                .eq("user_id", profile.user_id);
              await notify(event.id,
                profile.user_id,
                "payout_paid",
                "Payout sent",
                `💸 ${amountStr} is on its way to your bank account.`,
              );
            } else {
              // Record the failure so the dashboard can show a persistent
              // banner and the payout guard can hold future attempts.
              const reason =
                (payout as any).failure_message ||
                (payout as any).failure_code ||
                "Your bank rejected the transfer.";
              const { data: riskRow } = await serviceClient
                .from("profiles")
                .select("payout_failure_count")
                .eq("user_id", profile.user_id)
                .maybeSingle();
              const failureCount = Number((riskRow as any)?.payout_failure_count ?? 0) + 1;
              const patch: Record<string, unknown> = {
                payout_failure_count: failureCount,
                payout_failure_reason: reason,
                payout_failure_at: new Date().toISOString(),
                bank_status: "errored",
              };
              if (failureCount >= 2) {
                patch.payout_review_flag = true;
                patch.payout_review_reason = "Two or more failed payouts";
              }
              await serviceClient.from("profiles").update(patch).eq("user_id", profile.user_id);

              await notify(event.id,
                profile.user_id,
                "payout_failed",
                "Payout failed",
                `⚠️ We couldn't send your ${amountStr} payout. Please double-check your bank details and try again.`,
              );
            }

            await syncSellerBalance(event.id, profile.user_id);
          }
        }
        await logEvent(event, { amount: (payout.amount ?? 0) / 100 });
        break;
      }

      case "charge.dispute.created":
      case "charge.dispute.funds_withdrawn": {
        const dispute = event.data.object as Stripe.Dispute;
        const piId = dispute.payment_intent as string;
        const orders = piId ? await findOrdersByPaymentIntent(piId) : [];
        for (const o of orders) {
          const { data: newlyDisputed, error: disputeError } = await serviceClient
            .from("orders")
            .update({ disputed_at: new Date().toISOString(), updated_at: new Date().toISOString() })
            .eq("id", o.id).is('disputed_at', null).select('id');
          if (disputeError) throw disputeError;
          await notify(`dispute:${dispute.id}`, o.seller_id, "dispute_opened", "⚠️ Payment disputed",
            "A buyer has disputed a payment. Please contact support immediately.", o.id);
          await notify(`dispute:${dispute.id}`, o.buyer_id, 'dispute_opened_buyer', 'Payment under review.',
            'Your bank is reviewing this payment. Keep your order evidence and contact Flea support if you need help. A bank dispute does not confirm a refund.', o.id);
        }
        for (const sellerId of new Set(orders.map((o: any) => o.seller_id).filter(Boolean))) {
          await syncSellerBalance(event.id, sellerId as string);
        }
        await logEvent(event, {
          order_id: orders[0]?.id ?? null,
          buyer_id: orders[0]?.buyer_id ?? null,
          seller_id: orders[0]?.seller_id ?? null,
          amount: (dispute.amount ?? 0) / 100,
        });
        break;
      }

      case "charge.dispute.closed": {
        const dispute = event.data.object as Stripe.Dispute;
        const piId = dispute.payment_intent as string;
        const orders = piId ? await findOrdersByPaymentIntent(piId) : [];
        for (const o of orders) {
          await serviceClient
            .from("orders")
            .update({ disputed_at: null, updated_at: new Date().toISOString() })
            .eq("id", o.id);
        }
        for (const sellerId of new Set(orders.map((o: any) => o.seller_id).filter(Boolean))) {
          await syncSellerBalance(event.id, sellerId as string);
        }
        await logEvent(event, { order_id: orders[0]?.id ?? null, amount: (dispute.amount ?? 0) / 100 });
        break;
      }


      case "account.updated": {
        // Sync stripe_onboarding_complete + notify seller when verification state flips.
        const acct = event.data.object as Stripe.Account;
        try {
          const { data: profile } = await serviceClient
            .from("profiles")
            .select("user_id, stripe_onboarding_complete")
            .eq("stripe_account_id", acct.id)
            .maybeSingle();
          if (profile?.user_id) {
            const fullyVerified = !!(acct.charges_enabled && acct.payouts_enabled);
            const wasVerified = !!profile.stripe_onboarding_complete;
            await serviceClient
              .from("profiles")
              .update({ stripe_onboarding_complete: fullyVerified })
              .eq("user_id", profile.user_id);
            if (fullyVerified && !wasVerified) {
              if (!(await wasNotifiedRecently(profile.user_id, "seller_verified", 24))) {
                await notify(event.id,
                  profile.user_id,
                  "seller_verified",
                  "You're verified.",
                  "✅ Your seller account is fully verified. You can now receive payouts.",
                );
              }
            } else if (!fullyVerified && acct.requirements?.disabled_reason) {
              const alert = sellerVerificationAlert(acct);
              const deliveryKey = `${event.id}:${profile.user_id}:payment_action_required:`;
              const { data: recent, error: recentError } = await serviceClient.from('notifications')
                .select('delivery_key').eq('user_id', profile.user_id).eq('type', 'payment_action_required')
                .gte('created_at', new Date(Date.now() - 24 * 3600 * 1000).toISOString());
              if (recentError) throw recentError;
              await deliverSellerVerificationAlert({
                recentDeliveryKeys: (recent ?? []).map(row => row.delivery_key), deliveryKey, needsId: alert.needsId,
                notify: () => notify(event.id, profile.user_id, 'payment_action_required', alert.title, alert.message),
                email: async () => {
                  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
                  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
                  const recipientEmail = await getUserEmail(supabaseUrl, serviceKey, profile.user_id);
                  if (!recipientEmail) throw new Error('Seller verification email recipient unavailable');
                  const result = await sendTransactionalEmail({ supabaseUrl, serviceKey, recipientEmail,
                    templateName: 'seller-id-verification', idempotencyKey: `${event.id}:${profile.user_id}:seller-id-verification` });
                  if (!result.ok) throw new Error('Seller verification email could not be queued');
                },
              });
            }
          }
        } catch (e) {
          console.error("[stripe-webhook] account.updated handler failed", e);
          throw e;
        }
        await logEvent(event, {});
        break;
      }

      default:
        // Log everything for audit, but don't act
        await logEvent(event, {});
    }

    const { error: completionError } = await serviceClient.from('webhook_claims').update({ completed_at: new Date().toISOString() }).eq('event_id', event.id).eq('lease_id', leaseId);
    if (completionError) throw completionError;
    return new Response(JSON.stringify({ received: true }), {
      status: 200,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (error: any) {
    await logEdgeError({ functionName: "stripe-webhook", error: error, title: "Payment provider webhook failed", severity: "error", source: "payment" });
    console.error("[stripe-webhook] handler error:", error);
    await serviceClient.from('webhook_claims').update({ lease_until: new Date(0).toISOString() }).eq('event_id', event.id).eq('lease_id', leaseId).is('completed_at', null);
    return new Response(JSON.stringify({ received: false, error: 'Payment update could not be processed.' }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
