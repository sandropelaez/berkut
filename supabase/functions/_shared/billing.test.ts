// Berkut Plus billing: signature checks, what goes to Stripe, what comes back into
// the database, and that Shedwig Holmes' events in the shared Stripe account are ignored.
// @ts-nocheck: billing.js is plain JS shared with the Deno Edge Functions.
import { describe, expect, it } from "vitest";
import {
  PLANS, checkoutParams, corsHeaders, endpointUpToDate, form, foundingOpen, hmacHex, keyAllowed, parseCheckout,
  plainlyNotOurs, plansFingerprint, priceMatches, salesOpen, subscriptionArgs, subscriptionIdOf, testBuyer,
  verifyStripeSignature, WEBHOOK_EVENTS,
} from "./billing.js";
import { PLAN_LIST } from "../../../src/core/plans";

const USER = "00000000-0000-4000-8000-00000000000a";
const SITE = "https://www.berkutai.com";

describe("Berkut billing", () => {
  it("accepts a Stripe signature only with the right secret, payload and time", async () => {
    const secret = "whsec_test", payload = '{"id":"evt_1"}', t = 1_800_000_000;
    const sig = await hmacHex(secret, `${t}.${payload}`);
    const now = t * 1000;
    expect(await verifyStripeSignature(payload, `t=${t},v1=${sig}`, secret, { now })).toBe(true);
    expect(await verifyStripeSignature(payload, `t=${t},v1=deadbeef,v1=${sig}`, secret, { now })).toBe(true);
    expect(await verifyStripeSignature(payload + " ", `t=${t},v1=${sig}`, secret, { now })).toBe(false);
    expect(await verifyStripeSignature(payload, `t=${t},v1=${sig}`, "whsec_other", { now })).toBe(false);
    expect(await verifyStripeSignature(payload, `t=${t},v1=${sig}`, secret, { now: now + 10 * 60_000 })).toBe(false);
    expect(await verifyStripeSignature(payload, null, secret, { now })).toBe(false);
    expect(await verifyStripeSignature(payload, `t=${t},v1=${sig}`, null, { now })).toBe(false);
  });

  it("allows only Stripe test keys until BERKUT_LIVE=yes", () => {
    expect(keyAllowed("sk_test_abc")).toBe(true);
    expect(keyAllowed("rk_test_abc")).toBe(true);
    expect(keyAllowed("sk_live_abc")).toBe(false);
    expect(keyAllowed("sk_live_abc", "yes")).toBe(true);
    expect(keyAllowed("")).toBe(false);
    expect(keyAllowed("pk_test_abc")).toBe(false);
  });

  it("keeps checkout closed until sales_open is yes, except test buyers on a test key", () => {
    for (const v of [undefined, "", "no", "false", "1"]) expect(salesOpen(v)).toBe(false);
    expect(salesOpen("yes")).toBe(true);
    expect(testBuyer("A@x.test", "a@x.test, b@x.test", "sk_test_1")).toBe(true);
    expect(testBuyer("a@x.test", "a@x.test", "sk_live_1")).toBe(false);
    expect(testBuyer("c@x.test", "a@x.test", "sk_test_1")).toBe(false);
  });

  it("checks checkout requests; the founding price only while it's open", () => {
    expect(parseCheckout({ plan: "yearly" })).toEqual({ kind: "plan", plan: "yearly" });
    expect(parseCheckout({ plan: "founding" }, { founding: false }).error).toBeTruthy();
    expect(parseCheckout({ plan: "founding" }, { founding: true })).toEqual({ kind: "plan", plan: "founding" });
    expect(parseCheckout({ plan: "lifetime" }).error).toBeTruthy();
    expect(parseCheckout({ plan: "toString" }).error).toBeTruthy();
    expect(parseCheckout({ plan: "yearly", amount: 1 })).toEqual({ kind: "plan", plan: "yearly" });
    expect(parseCheckout(null).error).toBeTruthy();
    expect(foundingOpen("2027-03-31T23:59:59Z", Date.parse("2027-01-01"))).toBe(true);
    expect(foundingOpen("2027-03-31T23:59:59Z", Date.parse("2027-04-01"))).toBe(false);
    expect(foundingOpen("")).toBe(false);
    // No fixed end: open while founding_open is yes, whatever the date.
    expect(foundingOpen("", Date.parse("2030-01-01"), "yes")).toBe(true);
    expect(foundingOpen("2027-03-31T23:59:59Z", Date.parse("2027-04-01"), "no")).toBe(false);
  });

  it("names the learner, the price and Berkut's own return pages in a checkout", () => {
    const p = checkoutParams({ userId: USER, email: "l@x.test", priceId: "price_1", site: SITE });
    expect(p.mode).toBe("subscription");
    expect(p.client_reference_id).toBe(USER);
    expect(p.subscription_data.metadata).toEqual({ berkut_user_id: USER, app: "berkut" });
    expect(p.line_items).toEqual([{ price: "price_1", quantity: 1 }]);
    expect(p.customer_email).toBe("l@x.test");
    expect(p.success_url).toBe(`${SITE}/plans?welcome=1`);
    expect(p.cancel_url).toBe(`${SITE}/plans`);
    const again = checkoutParams({ userId: USER, customer: "cus_1", priceId: "price_2", site: SITE });
    expect(again.customer).toBe("cus_1");
    expect(again.customer_email).toBeUndefined();
    expect(form(p).get("subscription_data[metadata][berkut_user_id]")).toBe(USER);
  });

  it("turns a Berkut subscription into a plan row and ignores Shedwig's", () => {
    const sub = {
      id: "sub_1", status: "active", customer: "cus_1", cancel_at_period_end: false,
      metadata: { berkut_user_id: USER },
      items: { data: [{ price: { lookup_key: PLANS.founding.lookupKey }, current_period_end: 1_830_000_000 }] },
    };
    expect(subscriptionArgs(sub)).toEqual({
      p_user_id: USER, p_plan: "founding_yearly", p_status: "active",
      p_current_period_end: new Date(1_830_000_000 * 1000).toISOString(),
      p_cancel_at_period_end: false, p_customer: "cus_1", p_subscription: "sub_1",
    });
    // A price that lost its lookup key to a newer price still names its plan.
    expect(subscriptionArgs({ ...sub, items: { data: [{ price: { lookup_key: null, metadata: { app: "berkut", berkut_plan: "monthly" } } }] } })?.p_plan).toBe("monthly");
    expect(subscriptionArgs({ ...sub, metadata: { shedwig_user_id: USER } })).toBeNull();
    expect(subscriptionArgs({ ...sub, metadata: { berkut_user_id: "x' or 1=1" } })).toBeNull();
    expect(subscriptionArgs({ ...sub, items: { data: [{ price: { lookup_key: "shedwig_family_yearly" } }] } })).toBeNull();
    expect(subscriptionArgs({ ...sub, status: "weird" })).toBeNull();
    expect(plainlyNotOurs({ data: { object: { metadata: { shedwig_user_id: USER } } } })).toBe(true);
    expect(plainlyNotOurs({ data: { object: { metadata: { app: "shedwig" } } } })).toBe(true);
    expect(plainlyNotOurs({ data: { object: { metadata: { berkut_user_id: USER } } } })).toBe(false);
    expect(plainlyNotOurs({ data: { object: { metadata: {} } } })).toBe(false);
  });

  it("finds the subscription an event is about", () => {
    expect(subscriptionIdOf({ type: "customer.subscription.deleted", data: { object: { id: "sub_9" } } })).toBe("sub_9");
    expect(subscriptionIdOf({ type: "checkout.session.completed", data: { object: { mode: "subscription", subscription: "sub_8" } } })).toBe("sub_8");
    expect(subscriptionIdOf({ type: "checkout.session.completed", data: { object: { mode: "payment" } } })).toBeNull();
    expect(subscriptionIdOf({ type: "invoice.paid", data: { object: { parent: { subscription_details: { subscription: "sub_7" } } } } })).toBe("sub_7");
    expect(subscriptionIdOf({ type: "invoice.payment_failed", data: { object: { subscription: "sub_6" } } })).toBe("sub_6");
    for (const t of ["checkout.session.completed", "invoice.paid", "invoice.payment_failed", "customer.subscription.deleted"]) {
      expect(WEBHOOK_EVENTS).toContain(t);
    }
    expect(endpointUpToDate({ enabled_events: ["checkout.session.completed"] })).toBe(false);
    expect(endpointUpToDate({ enabled_events: WEBHOOK_EVENTS })).toBe(true);
  });

  it("replaces a Stripe price only when it no longer matches", () => {
    const p = PLANS.yearly;
    expect(priceMatches({ unit_amount: p.amount, currency: "usd", recurring: { interval: "year" } }, p)).toBe(true);
    expect(priceMatches({ unit_amount: p.amount + 100, currency: "usd", recurring: { interval: "year" } }, p)).toBe(false);
    expect(priceMatches({ unit_amount: p.amount, currency: "usd", recurring: { interval: "month" } }, p)).toBe(false);
    expect(priceMatches(undefined, p)).toBe(false);
    expect(plansFingerprint()).toContain(`${p.lookupKey}=${p.amount}/year`);
  });

  it("answers CORS for berkutai.com with and without www only", () => {
    expect(corsHeaders("https://berkutai.com", SITE)["Access-Control-Allow-Origin"]).toBe("https://berkutai.com");
    expect(corsHeaders("https://www.berkutai.com", SITE)["Access-Control-Allow-Origin"]).toBe(SITE);
    expect(corsHeaders("https://evil.example", SITE)["Access-Control-Allow-Origin"]).toBe(SITE);
  });

  it("shows the same prices on the Plans page as Stripe charges", () => {
    for (const shown of PLAN_LIST) {
      const charged = PLANS[shown.id];
      expect(charged, shown.id).toBeTruthy();
      expect(shown.amount).toBe(charged.amount);
      expect(shown.interval).toBe(charged.interval);
    }
    expect(PLAN_LIST.map((p) => p.id).sort()).toEqual(Object.keys(PLANS).sort());
  });
});

describe("support payments", () => {
  it("is a one-time checkout at a price the learner picks, never a plan", async () => {
    const { SUPPORT, supportArgs, supportPriceMatches, isPaymentCompletion } = await import("./billing.js");
    expect(parseCheckout({ kind: "support", amount: 999999 })).toEqual({ kind: "support" });
    const p = checkoutParams({ userId: USER, email: "l@x.test", priceId: "price_s", site: SITE, kind: "support" });
    expect(p.mode).toBe("payment");
    expect(p.subscription_data).toBeUndefined();
    expect(p.metadata).toEqual({ berkut_user_id: USER, app: "berkut", kind: "support" });
    expect(p.success_url).toBe(`${SITE}/plans?thanks=1`);
    expect(p.line_items).toEqual([{ price: "price_s", quantity: 1 }]);
    const good = { active: true, currency: "usd", recurring: null, custom_unit_amount: { minimum: SUPPORT.minimum, preset: SUPPORT.preset, maximum: SUPPORT.maximum } };
    expect(supportPriceMatches(good)).toBe(true);
    expect(supportPriceMatches({ ...good, custom_unit_amount: { ...good.custom_unit_amount, minimum: 1 } })).toBe(false);
    const session = { id: "cs_test_1", mode: "payment", payment_status: "paid", amount_total: 700, currency: "usd", metadata: p.metadata };
    expect(supportArgs(session)).toEqual({ p_user_id: USER, p_session: "cs_test_1", p_amount: 700, p_currency: "usd" });
    expect(supportArgs({ ...session, payment_status: "unpaid" })).toBeNull();
    expect(supportArgs({ ...session, metadata: { shedwig_user_id: USER, kind: "print" } })).toBeNull();
    expect(isPaymentCompletion("checkout.session.async_payment_succeeded")).toBe(true);
    expect(WEBHOOK_EVENTS).toContain("checkout.session.async_payment_succeeded");
  });
});

describe("support bounds", () => {
  it("shows the same bounds as Stripe uses", async () => {
    const { SUPPORT } = await import("./billing.js");
    const { SUPPORT_INFO } = await import("../../../src/core/plans");
    expect(SUPPORT_INFO).toEqual({ minimum: SUPPORT.minimum, preset: SUPPORT.preset, maximum: SUPPORT.maximum });
  });
});

describe("Managed Payments", () => {
  it("gives Berkut's products an eligible tax code, and re-runs setup to add it", async () => {
    const { TAX_CODE, SETUP_VERSION } = await import("./billing.js");
    expect(TAX_CODE).toMatch(/^txcd_\d{8}$/);
    expect(SETUP_VERSION).toBeGreaterThanOrEqual(2);
  });
});
