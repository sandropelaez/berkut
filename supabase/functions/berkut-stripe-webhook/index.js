// berkut-stripe-webhook: Stripe tells Berkut when a learner pays, renews, changes or
// cancels Berkut Plus. Deploy with JWT verification off (Stripe doesn't send a Supabase
// token); every request is checked against the webhook signing secret instead, which the
// setup route stored in berkut_billing_settings.
//
// The Stripe account is shared with Shedwig Holmes, so this endpoint also hears Shedwig's
// events. They're ignored: only subscriptions carrying berkut_user_id are written.
//
// Every handler is safe to run twice: plans are rewritten from the subscription as Stripe
// has it now (fetched fresh, so events arriving out of order can't leave a stale status).
import { isPaymentCompletion, plainlyNotOurs, subscriptionArgs, subscriptionIdOf, supportArgs, verifyStripeSignature } from "../_shared/billing.js";
import { json, rpc, stripe } from "../_shared/server.js";

let secret = null;

Deno.serve(async req => {
  if (req.method !== "POST") return json({ error: "POST only" }, 405);
  const payload = await req.text();
  secret ||= await rpc("berkut_billing_setting", { p_key: "webhook_secret" });
  if (!(await verifyStripeSignature(payload, req.headers.get("Stripe-Signature"), secret))) {
    secret = null; // re-read next time, in case setup replaced it
    return json({ error: "bad signature" }, 400);
  }
  const event = JSON.parse(payload);
  if (plainlyNotOurs(event)) return json({ received: true, ignored: true });
  try {
    const subId = subscriptionIdOf(event);
    if (subId) {
      const sub = await stripe(`subscriptions/${encodeURIComponent(subId)}`);
      const args = subscriptionArgs(sub);
      if (args) await rpc("berkut_apply_subscription", args);
    }
    if (isPaymentCompletion(event.type)) {
      const args = supportArgs(event.data.object);
      if (args) await rpc("berkut_record_support", args);
    }
    await rpc("berkut_claim_stripe_event", { p_id: event.id, p_type: event.type });
    return json({ received: true });
  } catch (e) {
    console.error(event.type, event.id, e);
    return json({ error: "failed, Stripe will retry" }, 500);
  }
});
