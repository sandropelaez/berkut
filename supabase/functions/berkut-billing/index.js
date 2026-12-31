// berkut-billing: what the Berkut app calls to pay for Berkut Plus. Deployed with JWT
// verification off: each route checks the learner's sign-in token itself.
//   POST /berkut-billing/checkout  {plan:"monthly"|"yearly"|"founding"} or {kind:"support"}
//        -> { url } of a Stripe Checkout page. Needs a signed-in learner. A support payment
//        is one-time; the learner chooses the amount on Stripe's page.
//   POST /berkut-billing/portal    -> { url } of Stripe's page to manage or cancel the plan.
//
// The first checkout or portal visit with a new Stripe key (or new prices) sets Stripe up:
// plan prices, Berkut's own webhook and portal settings, all tagged app=berkut, never
// touching Shedwig Holmes' prices, webhook or portal in the same Stripe account.
//
// Secret (Supabase > Edge Functions > Secrets): BERKUT_STRIPE_SECRET_KEY, or else the shared
// STRIPE_SECRET_KEY; a test key until BERKUT_LIVE=yes. Settings, as rows in
// berkut_billing_settings (or as BERKUT_* secrets): site_url, founding_open ("yes" offers the
// founding price until it's set to "no"), founding_until (optional ISO end date),
// sales_open ("yes" opens checkout to everyone; until then only Berkut admins can check out),
// test_buyers (comma-separated emails who may also check out, test key only).
import { CLOSED_MESSAGE, CURRENCY, SETUP_VERSION, STATEMENT_DESCRIPTOR, PLANS, SUPPORT, TAX_CODE, WEBHOOK_EVENTS, checkoutParams, corsHeaders, endpointUpToDate, foundingOpen, keyFingerprint, parseCheckout, plansFingerprint, priceMatches, salesOpen, supportPriceMatches, testBuyer } from "../_shared/billing.js";
import { HttpError, currentUser, env, json, rpc, setting, stripe, stripeKey } from "../_shared/server.js";

Deno.serve(async req => {
  const site = await setting("BERKUT_SITE_URL").catch(() => ""); // the app's address
  if (!/^https:\/\/[^/]+/.test(site)) return json({ error: "Payments aren't set up yet." }, 503);
  const cors = corsHeaders(req.headers.get("Origin"), site);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  try {
    if (req.method !== "POST") throw new HttpError(405, "POST only");
    const action = new URL(req.url).pathname.split("/").filter(Boolean).pop();
    if (action === "checkout") return json(await checkout(req, site), 200, cors);
    if (action === "portal") return json(await portal(req, site), 200, cors);
    throw new HttpError(404, "not found");
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 500;
    if (status >= 500) console.error(e);
    // 502/503 messages are written for learners; anything else at 500 stays in the logs.
    return json({ error: status === 500 ? "Something went wrong." : e.message }, status, cors);
  }
});

async function checkout(req, site) {
  const user = await currentUser(req);
  const profile = (await rpc("berkut_billing_profile", { p_user_id: user.id })) || {};
  const tester = !!user.email_confirmed_at && testBuyer(user.email, await setting("BERKUT_TEST_BUYERS"), stripeKey());
  if (!salesOpen(await setting("BERKUT_SALES_OPEN")) && !tester && !profile.admin) throw new HttpError(403, CLOSED_MESSAGE);
  const ask = parseCheckout(await req.json().catch(() => null), { founding: foundingOpen(await setting("BERKUT_FOUNDING_UNTIL"), Date.now(), await setting("BERKUT_FOUNDING_OPEN")) });
  if (ask.error) throw new HttpError(400, ask.error);
  if (ask.kind === "plan" && profile.member) throw new HttpError(409, "You already have Berkut Plus. Manage it from the Plans page.");
  await ensureSetup(site);
  const lookupKey = ask.kind === "support" ? SUPPORT.lookupKey : PLANS[ask.plan].lookupKey;
  const prices = await stripe("prices", { params: { "lookup_keys[]": lookupKey, active: "true" } });
  const priceId = prices.data?.[0]?.id;
  if (!priceId) throw new HttpError(503, "Payments aren't set up yet.");
  const session = await stripe("checkout/sessions", {
    method: "POST",
    params: checkoutParams({ userId: user.id, email: user.email, customer: profile.customer, priceId, site, kind: ask.kind }),
  });
  return { url: session.url };
}

async function portal(req, site) {
  const user = await currentUser(req);
  const profile = (await rpc("berkut_billing_profile", { p_user_id: user.id })) || {};
  if (!profile.customer) throw new HttpError(404, "There's no plan to manage yet.");
  await ensureSetup(site);
  const configuration = await rpc("berkut_billing_setting", { p_key: "portal_configuration" });
  const s = await stripe("billing_portal/sessions", {
    method: "POST",
    params: { customer: profile.customer, return_url: new URL("/plans", site).toString(), ...(configuration ? { configuration } : {}) },
  });
  return { url: s.url };
}

// Set Stripe up once per key and price list: skipped while the stored fingerprint matches.
async function ensureSetup(site) {
  const key = await keyFingerprint(stripeKey());
  const fp = `${key}:v${SETUP_VERSION}:${plansFingerprint()}`;
  const stored = String((await rpc("berkut_billing_setting", { p_key: "stripe_setup" })) || "");
  if (stored === fp) return;
  // A new key means another Stripe account or mode, where the stored webhook secret and
  // portal settings don't apply: make setup create them afresh.
  if (stored.split(":")[0] !== key) {
    for (const k of ["webhook_secret", "portal_configuration"]) await rpc("berkut_set_billing_setting", { p_key: k, p_value: "" });
  }
  const r = await setup(site);
  await rpc("berkut_set_billing_setting", { p_key: "stripe_setup", p_value: fp });
  console.log("Stripe set up for Berkut:", r.mode, r.done.join("; "));
}

// Everything Stripe needs for Berkut. Safe to repeat.
async function setup(site) {
  const done = [];

  // Products made before the tax code was needed get it now (Managed Payments refuses
  // a checkout without one). Only Berkut's own products, found by our lookup keys.
  async function ensureTaxCode(price, label) {
    const product = price?.product;
    const id = typeof product === "string" ? product : product?.id;
    if (!id) return;
    const current = typeof product === "string" ? (await stripe(`products/${id}`)) : product;
    if (current?.metadata?.app !== "berkut" || current?.tax_code === TAX_CODE) return;
    await stripe(`products/${id}`, { method: "POST", params: { tax_code: TAX_CODE } });
    done.push(`${label}: tax code set`);
  }

  // 1. Plan prices, found again later by their lookup keys. A price whose amount no
  //    longer matches PLANS is replaced: the new price takes over the lookup key.
  for (const p of Object.values(PLANS)) {
    const found = await stripe("prices", { params: { "lookup_keys[]": p.lookupKey } });
    const current = found.data?.[0];
    if (current) await ensureTaxCode(current, `product of ${p.lookupKey}`);
    if (priceMatches(current, p)) { done.push(`price ${p.lookupKey}: already there`); continue; }
    const meta = { app: "berkut", berkut_plan: p.plan };
    await stripe("prices", {
      method: "POST",
      params: {
        currency: CURRENCY, unit_amount: p.amount, recurring: { interval: p.interval },
        lookup_key: p.lookupKey, ...(current ? { transfer_lookup_key: "true" } : {}),
        ...(current?.product ? { product: typeof current.product === "string" ? current.product : current.product.id }
          : { product_data: { name: p.name, statement_descriptor: STATEMENT_DESCRIPTOR, tax_code: TAX_CODE, metadata: meta } }),
        metadata: meta,
      },
    });
    done.push(`price ${p.lookupKey}: ${current ? "replaced" : "created"}`);
  }

  // 1b. The choose-your-amount support price (one-time).
  {
    const found = await stripe("prices", { params: { "lookup_keys[]": SUPPORT.lookupKey } });
    const current = found.data?.[0];
    if (current) await ensureTaxCode(current, `product of ${SUPPORT.lookupKey}`);
    if (supportPriceMatches(current)) done.push(`price ${SUPPORT.lookupKey}: already there`);
    else {
      const meta = { app: "berkut", berkut_kind: "support" };
      await stripe("prices", {
        method: "POST",
        params: {
          currency: CURRENCY,
          custom_unit_amount: { enabled: "true", minimum: SUPPORT.minimum, preset: SUPPORT.preset, maximum: SUPPORT.maximum },
          lookup_key: SUPPORT.lookupKey, ...(current ? { transfer_lookup_key: "true" } : {}),
          ...(current?.product ? { product: typeof current.product === "string" ? current.product : current.product.id }
            : { product_data: { name: SUPPORT.name, statement_descriptor: STATEMENT_DESCRIPTOR, tax_code: TAX_CODE, metadata: meta } }),
          metadata: meta,
        },
      });
      done.push(`price ${SUPPORT.lookupKey}: ${current ? "replaced" : "created"}`);
    }
  }

  // 2. Berkut's own webhook. Stripe shows its signing secret only when it's created, so
  //    if we don't have it stored any more, replace the endpoint (ours only, found by URL).
  const url = `${env("SUPABASE_URL")}/functions/v1/berkut-stripe-webhook`;
  const have = await rpc("berkut_billing_setting", { p_key: "webhook_secret" });
  const endpoints = await stripe("webhook_endpoints", { params: { limit: 100 } });
  const mine = (endpoints.data || []).filter(e => e.url === url);
  if (mine.length && have) {
    if (!endpointUpToDate(mine[0])) {
      await stripe(`webhook_endpoints/${mine[0].id}`, { method: "POST", params: { enabled_events: WEBHOOK_EVENTS } });
      done.push("webhook: events updated");
    } else done.push("webhook: already there");
  } else {
    for (const e of mine) await stripe(`webhook_endpoints/${e.id}`, { method: "DELETE" });
    const created = await stripe("webhook_endpoints", {
      method: "POST",
      params: { url, enabled_events: WEBHOOK_EVENTS, description: "Berkut", metadata: { app: "berkut" } },
    });
    await rpc("berkut_set_billing_setting", { p_key: "webhook_secret", p_value: created.secret });
    done.push("webhook: created");
  }

  // 3. The page where learners manage or cancel Berkut Plus.
  if (await rpc("berkut_billing_setting", { p_key: "portal_configuration" })) done.push("portal: already there");
  else {
    const conf = await stripe("billing_portal/configurations", {
      method: "POST",
      params: {
        business_profile: { headline: "Berkut Plus", privacy_policy_url: new URL("/privacy", site).toString(), terms_of_service_url: new URL("/terms", site).toString() },
        default_return_url: new URL("/plans", site).toString(),
        features: {
          customer_update: { enabled: "true", allowed_updates: ["email"] },
          invoice_history: { enabled: "true" },
          payment_method_update: { enabled: "true" },
          subscription_cancel: { enabled: "true", mode: "at_period_end" },
        },
        metadata: { app: "berkut" },
      },
    });
    await rpc("berkut_set_billing_setting", { p_key: "portal_configuration", p_value: conf.id });
    done.push("portal: created");
  }
  return { ok: true, mode: stripeKey().includes("_live_") ? "live" : "test", done };
}
