// Berkut billing: the parts with no network or secrets, shared by the Supabase
// Edge Functions (Deno) and the unit tests (vitest). Plain JS, no imports.
// Ported from Shedwig Holmes' billing (shedwig-holmes-app), which shares this
// Supabase project and Stripe account: everything here is berkut_-named and
// tagged app=berkut so the two apps never touch each other's plans.

// Berkut Plus prices, in US cents. The setup route creates them in Stripe under
// these lookup keys. Change an amount here (and in src/core/plans.ts, which a
// test keeps in step) and the next checkout makes a new Stripe price and moves
// the lookup key to it; people already on a plan keep the price they joined at.
export const CURRENCY = "usd";
export const PLANS = {
  monthly:  { lookupKey: "berkut_plus_monthly",  plan: "monthly",         amount: 299,  interval: "month", name: "Berkut Plus (monthly)" },
  yearly:   { lookupKey: "berkut_plus_yearly",   plan: "yearly",          amount: 1900, interval: "year",  name: "Berkut Plus (yearly)" },
  founding: { lookupKey: "berkut_plus_founding", plan: "founding_yearly", amount: 900,  interval: "year",  name: "Berkut Plus founding member (yearly)" },
};
// A one-time payment of an amount the learner chooses, to help improve Berkut.
// Not a charitable donation and it unlocks nothing. Stripe's Checkout page asks for
// the amount (a price with custom_unit_amount), within these bounds, in US cents.
export const SUPPORT = {
  lookupKey: "berkut_support_once", name: "Support Berkut (one-time)",
  minimum: 200, preset: 500, maximum: 50000,
};
// Stripe's Managed Payments (on by default on the shared Berkutai account) sells as the
// merchant of record and refuses a checkout whose product has no eligible tax code.
// "Training Services - Self-study Web-based" fits a self-paced language course in the browser.
export const TAX_CODE = "txcd_20060058";
// What learners see on their card statement for plan payments. 5-22 characters.
export const STATEMENT_DESCRIPTOR = "BERKUT";
export const WEBHOOK_EVENTS = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "invoice.paid",
  "invoice.payment_failed",
  "customer.subscription.created",
  "customer.subscription.updated",
  "customer.subscription.deleted",
];
const STATUSES = new Set(["active", "trialing", "past_due", "unpaid", "canceled", "incomplete", "incomplete_expired", "paused"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const planForLookupKey = key => Object.values(PLANS).find(p => p.lookupKey === key)?.plan || null;

// The founding price is on offer while the founding_open setting is "yes", or until the
// optional founding_until date (ISO). There's no fixed end: it's closed by hand.
export function foundingOpen(until, now = Date.now(), open = "") {
  if (String(open || "").trim().toLowerCase() === "yes") return true;
  const t = Date.parse(until || "");
  return Number.isFinite(t) && now < t;
}

// Nobody can buy anything until launch: checkout is open to everyone only when the
// sales_open setting is "yes". Until then only a Berkut admin can start a (test) checkout.
export const salesOpen = value => String(value || "").trim().toLowerCase() === "yes";
export const CLOSED_MESSAGE = "Berkut Plus isn't open yet. It's coming soon.";

// Test learners (the test_buyers setting, comma-separated emails) may also check out before
// launch, but only while the Stripe key is a test key, so no real money can move for them.
export function testBuyer(email, list, key) {
  if (!email || !/^(sk|rk)_test_/.test(key || "")) return false;
  const want = String(email).trim().toLowerCase();
  return String(list || "").split(",").map(e => e.trim().toLowerCase()).filter(Boolean).includes(want);
}

// Only test keys until real payments are switched on (BERKUT_LIVE=yes).
export function keyAllowed(key, live) {
  if (!key) return false;
  if (/^(sk|rk)_test_/.test(key)) return true;
  return /^(sk|rk)_live_/.test(key) && live === "yes";
}

// Stripe's form encoding: {a: {b: [1, 2]}} -> a[b][0]=1&a[b][1]=2
export function form(obj, prefix = "", out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === "object") form(v, key, out);
    else out.append(key, String(v));
  }
  return out;
}

// ---------------------------------------------------------------- webhook signature
// Stripe-Signature: t=<unix>,v1=<hex hmac-sha256 of "<t>.<payload>">[,v1=...]
export async function verifyStripeSignature(payload, header, secret, { tolerance = 300, now = Date.now() } = {}) {
  if (!header || !secret) return false;
  const parts = header.split(",").map(p => p.split("="));
  const t = parts.find(([k]) => k === "t")?.[1];
  const sigs = parts.filter(([k]) => k === "v1").map(([, v]) => v);
  if (!t || !/^\d+$/.test(t) || !sigs.length) return false;
  if (Math.abs(now / 1000 - Number(t)) > tolerance) return false;
  const expected = await hmacHex(secret, `${t}.${payload}`);
  return sigs.some(s => safeEqual(s, expected));
}

export async function hmacHex(secret, message) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(message)));
  return [...mac].map(b => b.toString(16).padStart(2, "0")).join("");
}

export function safeEqual(a, b) {
  a = String(a); b = String(b);
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

// ---------------------------------------------------------------- checkout
// What a learner asked for, checked. Returns { error } or the cleaned request.
export function parseCheckout(body, { founding } = {}) {
  if (!body || typeof body !== "object") return { error: "bad request" };
  if (body.kind === "support") return { kind: "support" }; // the amount is chosen on Stripe's page
  const which = body.plan;
  if (typeof which !== "string" || !Object.hasOwn(PLANS, which)) return { error: "unknown plan" };
  if (which === "founding" && !founding) return { error: "the founding price has closed" };
  return { kind: "plan", plan: which };
}

// Stripe Checkout Session parameters. Return URLs come from the server's site_url
// setting, never from the request.
export function checkoutParams({ userId, email, customer, priceId, site, kind = "plan" }) {
  const back = new URL("/plans", site);
  if (kind === "support") {
    return {
      mode: "payment",
      client_reference_id: userId,
      success_url: new URL("/plans?thanks=1", site).toString(),
      cancel_url: back.toString(),
      metadata: { berkut_user_id: userId, app: "berkut", kind: "support" },
      ...(customer ? { customer } : { customer_email: email }),
      line_items: [{ price: priceId, quantity: 1 }],
      submit_type: "pay",
      payment_intent_data: {
        description: "Support Berkut",
        statement_descriptor_suffix: "BERKUT",
        metadata: { berkut_user_id: userId, app: "berkut", kind: "support" },
      },
    };
  }
  const ok = new URL("/plans?welcome=1", site);
  return {
    mode: "subscription",
    client_reference_id: userId,
    success_url: ok.toString(),
    cancel_url: back.toString(),
    metadata: { berkut_user_id: userId, app: "berkut" },
    ...(customer ? { customer } : { customer_email: email }),
    line_items: [{ price: priceId, quantity: 1 }],
    allow_promotion_codes: "true",
    subscription_data: { metadata: { berkut_user_id: userId, app: "berkut" } },
  };
}

// Does the support price still match SUPPORT?
export function supportPriceMatches(price) {
  const c = price?.custom_unit_amount;
  return !!price && price.active !== false && price.currency === CURRENCY && !price.recurring && !!c &&
    c.minimum === SUPPORT.minimum && c.preset === SUPPORT.preset && c.maximum === SUPPORT.maximum;
}

// Arguments for public.berkut_record_support from a completed support checkout.
export function supportArgs(session) {
  if (session?.mode !== "payment" || session.metadata?.app !== "berkut" || session.metadata?.kind !== "support") return null;
  if (session.payment_status !== "paid") return null;
  const userId = session.metadata.berkut_user_id;
  if (!UUID.test(userId || "") || !/^cs_[A-Za-z0-9_]+$/.test(session.id || "")) return null;
  return {
    p_user_id: userId,
    p_session: session.id,
    p_amount: session.amount_total ?? 0,
    p_currency: session.currency || CURRENCY,
  };
}

// Checkout events that can complete a support payment (a bank method can settle later).
export const isPaymentCompletion = type => type === "checkout.session.completed" || type === "checkout.session.async_payment_succeeded";

// Does a Stripe price still match what PLANS says?
export function priceMatches(price, p) {
  return !!price && price.unit_amount === p.amount && price.currency === CURRENCY &&
    price.recurring?.interval === p.interval && price.active !== false;
}

// A short fingerprint of the plan prices, so setup runs again when they change.
export function plansFingerprint() {
  return [...Object.values(PLANS).map(p => `${p.lookupKey}=${p.amount}/${p.interval}`),
    `${SUPPORT.lookupKey}=${SUPPORT.minimum}-${SUPPORT.preset}-${SUPPORT.maximum}`].join(",");
}

// ---------------------------------------------------------------- webhook -> database
// Arguments for public.berkut_apply_subscription from a Stripe subscription
// object fetched fresh from Stripe. Returns null when it isn't one of Berkut's
// (Shedwig's subscriptions in the same Stripe account carry shedwig_user_id).
export function subscriptionArgs(sub) {
  const userId = sub?.metadata?.berkut_user_id;
  if (!userId || !UUID.test(userId)) return null;
  const item = sub.items?.data?.[0];
  const plan = planForLookupKey(item?.price?.lookup_key) || planForMetadata(item?.price);
  if (!plan || !STATUSES.has(sub.status)) return null;
  // Stripe moved current_period_end onto the subscription items in 2025 API versions.
  const end = item?.current_period_end ?? sub.current_period_end;
  return {
    p_user_id: userId,
    p_plan: plan,
    p_status: sub.status,
    p_current_period_end: end ? new Date(end * 1000).toISOString() : null,
    p_cancel_at_period_end: !!sub.cancel_at_period_end,
    p_customer: typeof sub.customer === "string" ? sub.customer : sub.customer?.id || null,
    p_subscription: sub.id,
  };
}

// A price that has lost its lookup key to a newer one still says which plan it is.
function planForMetadata(price) {
  const p = price?.metadata?.app === "berkut" && price.metadata.berkut_plan;
  return Object.values(PLANS).some(x => x.plan === p) ? p : null;
}

const idOf = x => (typeof x === "string" ? x : x?.id) || null;

// Does an existing webhook endpoint listen to every event we need?
export function endpointUpToDate(e) {
  const on = e?.enabled_events || [];
  return on.includes("*") || WEBHOOK_EVENTS.every(t => on.includes(t));
}

// Bump when setup() learns something new (events, portal), so it runs once more
// for the key already in use. Setup is safe to repeat.
export const SETUP_VERSION = 2; // 2: tax code on every Berkut product

// Which subscription an event is about, if any.
export function subscriptionIdOf(event) {
  const o = event?.data?.object;
  if (!o) return null;
  if (event.type.startsWith("customer.subscription.")) return o.id;
  if (event.type === "checkout.session.completed" && o.mode === "subscription") return idOf(o.subscription);
  // Invoices: the subscription moved to parent.subscription_details in 2025 API versions.
  if (event.type.startsWith("invoice.")) return idOf(o.parent?.subscription_details?.subscription ?? o.subscription);
  return null;
}

// An event that is plainly Shedwig's (or anything else's) can be skipped without
// asking Stripe. Subscription objects carry our metadata; others are checked later.
export function plainlyNotOurs(event) {
  const md = event?.data?.object?.metadata;
  if (!md || typeof md !== "object") return false;
  if (md.berkut_user_id || md.app === "berkut") return false;
  return !!(md.shedwig_user_id || (md.app && md.app !== "berkut"));
}

// CORS: Berkut's own origin only (with and without www).
export function corsHeaders(origin, site) {
  const u = new URL(site);
  const twin = u.hostname.startsWith("www.") ? u.hostname.slice(4) : `www.${u.hostname}`;
  const allowed = [u.origin, `${u.protocol}//${twin}`];
  return {
    "Access-Control-Allow-Origin": allowed.includes(origin) ? origin : u.origin,
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

// A short fingerprint of the Stripe key, so setup reruns when the key changes
// (for example from test to live) and is skipped otherwise.
export async function keyFingerprint(key) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(key))));
  return [...d.slice(0, 8)].map(b => b.toString(16).padStart(2, "0")).join("");
}
