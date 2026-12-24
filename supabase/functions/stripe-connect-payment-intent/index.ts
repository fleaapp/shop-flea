import { saveCheckoutQuote } from "../_shared/checkoutSafety.ts";
// stripe-connect-payment-intent
// Creates a PaymentIntent + Customer + Ephemeral Key for native wallet/card
// confirmation and web payment flows. Mirrors stripe-connect-checkout fee math,
// coupon logic, and Connect destination-charge routing — but returns a
// client_secret instead of redirecting to a hosted checkout session.
//
// Response:
//   { clientSecret, ephemeralKey, customerId, publishableKey,
//     paymentIntentId, amount, sellerAccountId, clientStripeAccountId }

import { serve } from "https://deno.land/std@0.190.0/http/server.ts";
import Stripe from "https://esm.sh/stripe@18.5.0";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { isStripePermissionError, logStripeScopeGap } from "../_shared/stripeErrors.ts";
import { rejectUntrustedOrigin } from "../_shared/cors.ts";
import { checkRateLimit, callerKey, tooManyRequests } from "../_shared/rateLimit.ts";
import { logEdgeError } from "../_shared/logError.ts";
import { calculateSecureCheckoutFee, calculateTransactionFee } from "../_shared/fees.ts";
import { couponAlreadyUsed } from "../_shared/coupons.ts";


const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
  Vary: "Origin",
};


const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_CART_ITEMS = 50;

function isUuid(v: unknown): v is string {
  return typeof v === "string" && UUID_RE.test(v);
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: corsHeaders });
  }
  const originBlock = rejectUntrustedOrigin(req);
  if (originBlock) return originBlock;


  try {
    const supabaseClient = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_ANON_KEY") ?? "",
      { global: { headers: { Authorization: req.headers.get("Authorization")! } } }
    );
    const { data: { user }, error: authError } = await supabaseClient.auth.getUser();
    if (authError || !user) {
      return new Response(JSON.stringify({ error: "Unauthorized" }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status: 401,
      });
    }

    // Rate limit: guards against card-testing loops. 15 intents per user / 10 min.
    if (!(await checkRateLimit(callerKey(req, "payment-intent", user.id), 15, 600))) {
      return tooManyRequests(corsHeaders, "Too many payment attempts. Please wait a few minutes.");
    }



    const { items, shipping, shippingBySeller, expectedAmountCents, couponCode, saveCard } = await req.json();
    const jsonError = (status: number, code: string, message: string, extra: Record<string, unknown> = {}) =>
      new Response(JSON.stringify({ error: message, code, ...extra }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
        status,
      });
    if (!Array.isArray(items) || items.length === 0) {
      return jsonError(400, "no_items", "No items provided.");
    }
    if (items.length > MAX_CART_ITEMS) {
      return jsonError(400, "cart_too_large", "Checkout is limited to 50 items.");
    }
    for (const item of items) {
      if (!isUuid(item?.id)) {
        return jsonError(400, "invalid_item_id", "One or more item IDs are invalid.");
      }
      // sellerId is optional: older shipped app builds omit it, and the real
      // seller is always derived from the listings table below. Only reject a
      // value that is present but malformed.
      if (item?.sellerId !== undefined && item?.sellerId !== null && !isUuid(item.sellerId)) {
        return jsonError(400, "invalid_item_id", "One or more item IDs are invalid.");
      }
    }
    // The client sends this as an array of [sellerId, cost] tuples; older
    // payloads may send a plain object map. Validate the seller ids in both shapes.
    if (shippingBySeller && typeof shippingBySeller === "object") {
      const sellerIds = Array.isArray(shippingBySeller)
        ? shippingBySeller.map((entry: any) => (Array.isArray(entry) ? entry[0] : undefined))
        : Object.keys(shippingBySeller);
      for (const sellerId of sellerIds) {
        if (!isUuid(sellerId)) {
          return jsonError(400, "invalid_seller_id", "Invalid seller ID in shipping map.");
        }
      }
    }


    // Gate: block buying while the buyer has a negative Stripe Connect balance
    // (i.e. they owe money as a seller). They must settle before making new purchases.
    {
      const svc = createClient(
        Deno.env.get("SUPABASE_URL") ?? "",
        Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
        { auth: { persistSession: false, autoRefreshToken: false } },
      );
      const { data: buyerProfile } = await svc
        .from("profiles")
        .select("negative_balance_cents")
        .eq("user_id", user.id)
        .maybeSingle();
      const owed = Number(buyerProfile?.negative_balance_cents ?? 0);
      if (owed > 0) {
        return new Response(
          JSON.stringify({ error: "negative_balance", code: "negative_balance", amountCents: owed }),
          { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }
    }

    const serviceClient = createClient(
      Deno.env.get("SUPABASE_URL") ?? "",
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
      { auth: { persistSession: false, autoRefreshToken: false } }
    );


    const itemIds = items.map((i: { id: string }) => i.id).filter(Boolean);
    if (itemIds.length !== items.length) {
      return jsonError(400, "invalid_item_ids", "Invalid item ids.");
    }

    const { data: listingRows, error: listingErr } = await serviceClient
      .from("listings")
      .select("id, user_id, status, price, title, images, shipping_price")
      .in("id", itemIds);
    if (listingErr || !listingRows || listingRows.length !== itemIds.length) {
      return jsonError(409, "listings_unavailable", "Could not verify the items in your cart. Please refresh and try again.");
    }
    if (listingRows.some((l: any) => l.status !== "active")) {
      return jsonError(409, "item_no_longer_available", "One or more items are no longer available.");
    }
    // Minimum price: below this the fixed fee portions exceed the charge itself
    // and Stripe rejects the PaymentIntent. Enforced here so older app builds
    // cannot bypass the client-side check.
    const MIN_LISTING_PRICE = 3;
    if (listingRows.some((l: any) => Number(l.price) < MIN_LISTING_PRICE)) {
      return jsonError(409, "item_below_minimum_price", `Items must be priced at $${MIN_LISTING_PRICE.toFixed(2)} or more.`);
    }
    const sellerIds = Array.from(new Set(listingRows.map((l: any) => l.user_id)));
    if (sellerIds.length !== 1) {
      return jsonError(400, "multi_seller_checkout", "All items in a checkout must belong to the same seller.");
    }
    const sellerId = sellerIds[0];
    if (sellerId === user.id) {
      return jsonError(400, "own_item", "You can't purchase your own items.");
    }
    // Seller must be available (not blocked, paused or inactive for more than 30 days) -
    // the same rule the home feed, cart and offers use. Apple reviewers are
    // exempt so the review demo seller always works.
    {
      const { data: buyerFlag } = await serviceClient
        .from("profiles").select("is_apple_reviewer").eq("user_id", user.id).maybeSingle();
      if (buyerFlag?.is_apple_reviewer !== true) {
        const { data: available, error: availErr } = await serviceClient
          .rpc("seller_is_available", { _user_id: sellerId });
        if (availErr) {
          console.error("seller_is_available failed", availErr);
          return jsonError(503, "availability_check_failed", "Could not check seller availability. Please try again.");
        } else if (available !== true) {
          return jsonError(409, "seller_unavailable", "This seller isn't available right now, so these items can't be bought.");
        }
      }
    }


    const { data: pairBlocked, error: blockError } = await serviceClient.rpc('users_blocked', { p_first: user.id, p_second: sellerId });
    if (blockError) return jsonError(503, 'block_check_failed', 'Could not check this purchase. Please try again.');
    if (pairBlocked) return jsonError(403, 'user_blocked', 'This purchase is unavailable because one user blocked the other.');

    const listingById = new Map(listingRows.map((l: any) => [l.id, l]));

    // Accepted offers are looked up server-side; the client never supplies the
    // discounted price. Only live (unexpired) accepted offers for this buyer count.
    const acceptedOfferByListing = new Map<string, { id: string; amount: number }>();
    {
      const { data: offerRows, error: offerError } = await serviceClient.rpc("get_accepted_offer_prices", {
        _buyer_id: user.id,
        _listing_ids: itemIds,
      });
      if (offerError) return jsonError(503, "offer_check_failed", "Could not check offer prices. Please try again.");
      (offerRows ?? []).forEach((row: any) => {
        acceptedOfferByListing.set(row.listing_id, { id: row.offer_id, amount: Number(row.amount) });
      });
    }

    const authoritativeItems = itemIds.map((id: string) => {
      const l: any = listingById.get(id);
      const offer = acceptedOfferByListing.get(l.id);
      return {
        id: l.id,
        title: l.title,
        price: offer ? offer.amount : Number(l.price),
        shippingPrice: Number(l.shipping_price || 0),
        offerId: offer?.id ?? null,
      };
    });

    // Seller bundle settings (also used for the item-level bundle discount below).
    const { data: sellerProfile } = await serviceClient
      .from("profiles")
      .select("stripe_account_id, bundle_shipping_mode, bundle_shipping_discount_percent, bundle_item_discount_percent")
      .eq("user_id", sellerId).maybeSingle();

    // Bundle offer: % off item prices on 2+ items from the same seller.
    // Items already on an accepted offer are excluded (no double discount).
    {
      const r2 = (n: number) => Math.round(n * 100) / 100;
      const itemDiscountPct = String((sellerProfile as any)?.bundle_shipping_mode || "none") === "item_discount"
        && authoritativeItems.length >= 2
        ? Math.max(0, Math.min(100, Number((sellerProfile as any)?.bundle_item_discount_percent || 0)))
        : 0;
      if (itemDiscountPct > 0) {
        for (const it of authoritativeItems) {
          if (it.offerId) continue;
          it.price = r2(it.price * (1 - itemDiscountPct / 100));
        }
      }
    }

    const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY") || "", {
      apiVersion: "2025-08-27.basil",
    });
    const publishableKey = Deno.env.get("STRIPE_PUBLISHABLE_KEY") || "";

    // -------- APPLE REVIEWER REAL APPLE PAY --------
    // Apple reviewers must see and complete the REAL Apple Pay sheet. Stripe
    // test mode cannot process real Apple Pay tokens, so we use a live
    // authorize-only (manual-capture) PaymentIntent on the platform account.
    // The authorization is voided in finalize-checkout immediately after — no
    // funds are captured, no transfer to the seller, no payout. The reviewer
    // never sees the demo short-circuit; they go through the genuine flow.
    const { data: reviewerRow } = await serviceClient
      .from("profiles")
      .select("is_apple_reviewer")
      .eq("user_id", user.id)
      .maybeSingle();
    if (reviewerRow?.is_apple_reviewer === true) {
      const r2 = (n: number) => Math.round(n * 100) / 100;
      const reviewerItemsTotal = authoritativeItems.reduce((s, i) => s + i.price, 0);
      const reviewerRawShipping = authoritativeItems.reduce((s, i) => s + (Number(i.shippingPrice) || 0), 0);
      const reviewerIsBundle = authoritativeItems.length >= 2;
      const reviewerBundleMode = String((sellerProfile as any)?.bundle_shipping_mode || "none");
      const reviewerBundlePct = Number((sellerProfile as any)?.bundle_shipping_discount_percent || 0);
      let reviewerShipping = reviewerRawShipping;
      if (reviewerIsBundle && reviewerBundleMode === "free") reviewerShipping = 0;
      else if (reviewerIsBundle && reviewerBundleMode === "discounted" && reviewerBundlePct > 0) {
        reviewerShipping = reviewerRawShipping * (1 - Math.max(0, Math.min(100, reviewerBundlePct)) / 100);
      }
      reviewerShipping = r2(reviewerShipping);
      const reviewerSubtotal = reviewerItemsTotal + reviewerShipping;
      const reviewerSecureFee = calculateSecureCheckoutFee(reviewerSubtotal);
      const reviewerAmountCents = Math.round((reviewerSubtotal + reviewerSecureFee) * 100);

      // Find or create the reviewer's Stripe customer (for ephemeral key).
      let reviewerCustomerId: string | undefined;
      const reviewerExisting = await stripe.customers.list({ email: user.email, limit: 1 });
      if (reviewerExisting.data.length > 0) {
        reviewerCustomerId = reviewerExisting.data[0].id;
      } else {
        const created = await stripe.customers.create({
          email: user.email,
          metadata: { flea_user_id: user.id, is_apple_reviewer: "true" },
        });
        reviewerCustomerId = created.id;
      }

      const reviewerPi = await stripe.paymentIntents.create({
        amount: reviewerAmountCents,
        currency: "aud",
        customer: reviewerCustomerId,
        capture_method: "manual",
        automatic_payment_methods: { enabled: true },
        description: "Flea - App Store Review",
        statement_descriptor_suffix: "FLEA",
        metadata: {
          is_apple_reviewer: "true",
          item_ids: itemIds.join(","),
          flea_buyer_id: user.id,
          flea_seller_id: sellerId,
          buyer_total_aud: (reviewerSubtotal + reviewerSecureFee).toFixed(2),
          secure_checkout_fee_aud: reviewerSecureFee.toFixed(2),
        },
      });

      await saveCheckoutQuote(serviceClient, reviewerPi, {
        buyer_id: user.id, seller_id: sellerId, seller_account_id: null,
        amount_cents: reviewerAmountCents, items: authoritativeItems,
        shipping_amount: reviewerShipping, secure_checkout_fee: reviewerSecureFee,
        transaction_fee: 0, coupon: null, is_reviewer: true,
      });

      const reviewerEphemeralKey = await stripe.ephemeralKeys.create(
        { customer: reviewerCustomerId },
        { apiVersion: "2025-08-27.basil" },
      );

      return new Response(JSON.stringify({
        clientSecret: reviewerPi.client_secret,
        paymentIntentId: reviewerPi.id,
        ephemeralKey: reviewerEphemeralKey.secret,
        customerId: reviewerCustomerId,
        publishableKey,
        livemode: Boolean(reviewerPi.livemode),
        amount: reviewerAmountCents,
        currency: "aud",
        merchantDisplayName: "Flea",
        sellerAccountId: null,
        clientStripeAccountId: null,
      }), { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 200 });
    }

    if (!sellerProfile?.stripe_account_id) {
      return new Response(
        JSON.stringify({ error: "Seller is not set up to receive payments.", code: "seller_not_connected" }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 409 },
      );
    }
    const sellerStripeAccountId = sellerProfile.stripe_account_id;

    // Verify seller can accept charges. payouts_enabled is intentionally NOT
    // required — brand new AU sellers can have payouts paused during Stripe's
    // fraud-hold window but are still able to accept charges legitimately.
    // If our Stripe key is a restricted key without accounts_kyc_basic_read
    // scope, this call throws — degrade gracefully rather than block checkout.
    let sellerLabel = "";
    try {
      const acct = await stripe.accounts.retrieve(sellerStripeAccountId);
      if (!acct.charges_enabled) {
        return new Response(
          JSON.stringify({ error: "This seller is temporarily unable to accept payments.", code: "seller_charges_disabled" }),
          { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 409 },
        );
      }
      sellerLabel =
        acct.business_profile?.name ||
        acct.settings?.dashboard?.display_name ||
        [acct.individual?.first_name, acct.individual?.last_name].filter(Boolean).join(" ") ||
        acct.company?.name || "";
    } catch (e) {
      if (isStripePermissionError(e)) {
        console.warn("[stripe-connect-payment-intent] scope gap on accounts.retrieve — proceeding without preflight");
        await logStripeScopeGap(serviceClient, "stripe-connect-payment-intent", e, { sellerStripeAccountId });
        // Continue: Stripe will still reject the PaymentIntent if the account
        // truly cannot accept charges, and the buyer will see a real error.
      } else {
        throw e;
      }
    }

    // Fees
    const round2 = (n: number) => Math.round(n * 100) / 100;
    const itemsTotal = authoritativeItems.reduce((s, i) => s + i.price, 0);
    const rawShippingAmount = authoritativeItems.reduce((s, i) => s + (Number(i.shippingPrice) || 0), 0);
    const isBundle = authoritativeItems.length >= 2;
    const bundleMode = String((sellerProfile as any)?.bundle_shipping_mode || "none");
    const bundleDiscountPercent = Number((sellerProfile as any)?.bundle_shipping_discount_percent || 0);
    let shippingAmount = rawShippingAmount;
    if (isBundle && bundleMode === "free") {
      shippingAmount = 0;
    } else if (isBundle && bundleMode === "discounted" && bundleDiscountPercent > 0) {
      const pct = Math.max(0, Math.min(100, bundleDiscountPercent));
      shippingAmount = rawShippingAmount * (1 - pct / 100);
    }
    shippingAmount = round2(shippingAmount);

    const clientShippingTotal = Array.isArray(shippingBySeller)
      ? shippingBySeller.reduce((sum: number, entry: unknown) => {
          const pair = Array.isArray(entry) ? entry : [];
          return sum + Number(pair[1] || 0);
        }, 0)
      : Number(shipping) || 0;
    const subtotal = itemsTotal + shippingAmount;
    // Fee math lives in _shared/fees.ts so buyer/seller totals can never drift
    // between checkout, finalisation and refunds.
    let secureCheckoutFee = calculateSecureCheckoutFee(subtotal);
    const transactionFee = calculateTransactionFee(subtotal);


    let appliedCoupon: { id: string; code: string; type: string } | null = null;
    const normalizedCode = String(couponCode || "").trim().toUpperCase();
    if (normalizedCode) {
      const { data: c } = await serviceClient
        .from("coupons")
        .select("id, code, type, active, starts_at, expires_at, max_redemptions, redemption_count")
        .eq("code", normalizedCode).maybeSingle();
      const now = Date.now();
      if (c && c.active
        && (!c.starts_at || new Date(c.starts_at).getTime() <= now)
        && (!c.expires_at || new Date(c.expires_at).getTime() >= now)
        && (c.max_redemptions === null || c.redemption_count < c.max_redemptions)
        && !(await couponAlreadyUsed(serviceClient, c.id, user.id))) {
        if (c.type === "waive_buyer_fee") secureCheckoutFee = 0;
        appliedCoupon = { id: c.id, code: c.code, type: c.type };
      }
      console.log("[coupon] input=", couponCode, "normalized=", normalizedCode, "matched=", !!appliedCoupon, "fee=", secureCheckoutFee);
    }

    const buyerTotalDollars = subtotal + secureCheckoutFee;
    const amountCents = Math.round(buyerTotalDollars * 100);
    // Application fee collects both the buyer Secure Checkout Fee and the seller Transaction Fee.
    // Clamped below the charge: on very cheap items (or when a coupon waives the
    // buyer fee) the fixed portions can otherwise exceed the amount and Stripe
    // rejects the PaymentIntent outright.
    const applicationFeeAmount = Math.min(
      Math.round((secureCheckoutFee + transactionFee) * 100),
      Math.max(amountCents - 1, 0),
    );

    const clientExpectedAmountCents = Number(expectedAmountCents);
    if (Number.isFinite(clientExpectedAmountCents) && Math.round(clientExpectedAmountCents) !== amountCents) {
      console.warn("[stripe-connect-payment-intent] amount mismatch", {
        itemIds,
        itemsTotal,
        rawShippingAmount: round2(rawShippingAmount),
        serverShippingAmount: shippingAmount,
        clientShippingTotal: round2(clientShippingTotal),
        secureCheckoutFee,
        serverAmountCents: amountCents,
        clientExpectedAmountCents: Math.round(clientExpectedAmountCents),
        bundleMode,
        bundleDiscountPercent,
      });
      return new Response(JSON.stringify({
        error: "Checkout total changed. Please reopen checkout and try again.",
        code: "checkout_amount_mismatch",
        serverAmountCents: amountCents,
        clientExpectedAmountCents: Math.round(clientExpectedAmountCents),
      }), { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 409 });
    }

    // Find or create Stripe customer for the buyer (needed for saved cards + ephemeral key)
    let customerId: string | undefined;
    const existing = await stripe.customers.list({ email: user.email, limit: 1 });
    if (existing.data.length > 0) {
      customerId = existing.data[0].id;
    } else {
      const created = await stripe.customers.create({
        email: user.email,
        metadata: { flea_user_id: user.id },
      });
      customerId = created.id;
    }

    const description = sellerLabel ? `Flea — ${sellerLabel}` : "Flea order";

    // Idempotency: include EVERY parameter that materially changes the
    // PaymentIntent request. If any of these change (coupon toggled, seller
    // changed, fee logic changed, request shape bumped), we get a fresh key
    // and never collide with a stale one Stripe cached for 24h.
    // PI_REQUEST_VERSION: bump whenever the paymentIntents.create body shape
    // changes so old cached keys can't collide with new params.
    const PI_REQUEST_VERSION = "v10-2026-11-05-saved-quote";
    const idemBasis = [
      PI_REQUEST_VERSION,
      user.id,
      customerId ?? "",
      sellerStripeAccountId,
      itemIds.slice().sort().join(","),
      amountCents,
      applicationFeeAmount,
      appliedCoupon?.code ?? "",
      saveCard ? "s" : "n",
      JSON.stringify(authoritativeItems),
    ].join("|");
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(idemBasis));
    const idemHash = Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
    const baseIdempotencyKey = `flea-pi-${idemHash}`;

    const piParams: Stripe.PaymentIntentCreateParams = {
      amount: amountCents,
      currency: "aud",
      customer: customerId,
      description,
      statement_descriptor_suffix: "FLEA",
      application_fee_amount: applicationFeeAmount,
      // Restore the known working Connect destination-charge shape for native
      // wallet confirmation. Funds still route to the seller;
      // Flea still collects only the buyer fee.
      on_behalf_of: sellerStripeAccountId,
      transfer_data: { destination: sellerStripeAccountId },
      automatic_payment_methods: { enabled: true },
      // Let issuers challenge with 3DS instead of hard-declining a first-time
      // manual card entry on a new merchant descriptor.
      payment_method_options: { card: { request_three_d_secure: "automatic" } },
      ...(saveCard ? { setup_future_usage: "off_session" as const } : {}),
      metadata: {
        item_ids: itemIds.join(","),
        secure_checkout_fee_aud: secureCheckoutFee.toFixed(2),
        transaction_fee_aud: transactionFee.toFixed(2),
        buyer_total_aud: buyerTotalDollars.toFixed(2),
        flea_buyer_id: user.id,
        flea_seller_id: sellerId,
        ...(appliedCoupon ? { coupon_code: appliedCoupon.code, coupon_id: appliedCoupon.id } : {}),
      },
    };

    // Retry on idempotency conflict — a stale key from an earlier deploy would
    // otherwise block this buyer for 24h. We retry once with a random suffix.
    let pi: Stripe.PaymentIntent;
    try {
      pi = await stripe.paymentIntents.create(piParams, { idempotencyKey: baseIdempotencyKey });
    } catch (e: any) {
      const isIdemConflict =
        e?.type === "StripeIdempotencyError" ||
        e?.rawType === "idempotency_error" ||
        String(e?.raw?.type ?? "") === "idempotency_error";
      if (!isIdemConflict) throw e;
      const suffix = crypto.randomUUID().replace(/-/g, "").slice(0, 12);
      console.warn(
        `[stripe-connect-payment-intent] idempotency conflict on ${baseIdempotencyKey}; retrying with fresh key`,
      );
      pi = await stripe.paymentIntents.create(piParams, {
        idempotencyKey: `${baseIdempotencyKey}-r${suffix}`,
      });
    }

    // Ephemeral key is returned for native clients that need saved-card context.
    const ephemeralKey = await stripe.ephemeralKeys.create(
      { customer: customerId },
      { apiVersion: "2025-08-27.basil" }
    );

    await saveCheckoutQuote(serviceClient, pi, {
      buyer_id: user.id, seller_id: sellerId, seller_account_id: sellerStripeAccountId,
      amount_cents: amountCents, items: authoritativeItems, shipping_amount: shippingAmount,
      secure_checkout_fee: secureCheckoutFee, transaction_fee: transactionFee,
      coupon: appliedCoupon, is_reviewer: false,
    });

    return new Response(JSON.stringify({
      clientSecret: pi.client_secret,
      paymentIntentId: pi.id,
      ephemeralKey: ephemeralKey.secret,
      customerId,
      publishableKey,
      livemode: Boolean(pi.livemode),
      amount: amountCents,
      currency: "aud",
      merchantDisplayName: "Flea",
      sellerAccountId: sellerStripeAccountId,
      // Destination-charge PaymentIntents live on the platform account. Keep
      // client confirmation on the platform; only set this for future direct
      // charges created with a Stripe-Account request option.
      clientStripeAccountId: null,
    }), { headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 200 });
  } catch (error) {
    await logEdgeError({ functionName: "stripe-connect-payment-intent", error: error, title: "Checkout failed for a buyer", severity: "error", source: "payment" });
    console.error("[stripe-connect-payment-intent] error:", error);
    return new Response(JSON.stringify({
      error: (error as Error)?.message || "Payment could not be started. Please try again.",
      code: (error as any)?.code || "unexpected_error",
    }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" }, status: 500,
    });

  }
});
