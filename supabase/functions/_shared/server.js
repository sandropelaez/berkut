// Network helpers for the Berkut billing functions (Deno, Supabase Edge Functions).
// Talks to Stripe and to the database with fetch only: no SDKs to keep patched.
import { form, keyAllowed } from "./billing.js";

export const env = name => Deno.env.get(name) || "";

// Berkut's own key if it has one, else the key Shedwig already uses: both apps
// share the "Berkutai" Stripe account, so the same test key works for both.
export const stripeKey = () => env("BERKUT_STRIPE_SECRET_KEY") || env("STRIPE_SECRET_KEY");

const SUPABASE_URL = () => env("SUPABASE_URL");
const SERVICE_KEY = () => env("SUPABASE_SECRET_KEY") || env("SUPABASE_SERVICE_ROLE_KEY");
const PUBLIC_KEY = () => env("SUPABASE_PUBLISHABLE_KEY") || env("SUPABASE_ANON_KEY");

export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });
}

// ---------------------------------------------------------------- Stripe
export async function stripe(path, { method = "GET", params } = {}) {
  const key = stripeKey();
  if (!keyAllowed(key, env("BERKUT_LIVE"))) throw new HttpError(503, "Payments aren't set up yet.");
  let url = `https://api.stripe.com/v1/${path}`;
  const init = { method, headers: { Authorization: `Bearer ${key}`, "Stripe-Version": "2025-03-31.basil" } };
  if (params && method === "GET") url += `?${form(params)}`;
  else if (params) { init.body = form(params); init.headers["Content-Type"] = "application/x-www-form-urlencoded"; }
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    // Stripe's own message (which can echo part of the key) stays in the function logs;
    // learners get a plain one.
    console.error("Stripe", method, path, res.status, data?.error?.type, data?.error?.message);
    throw new HttpError(502, "Payments aren't working right now. Please try again in a little while.");
  }
  return data;
}

// ---------------------------------------------------------------- database (service role)
function serviceHeaders() {
  const key = SERVICE_KEY();
  const h = { apikey: key, "Content-Type": "application/json" };
  if (key.startsWith("eyJ")) h.Authorization = `Bearer ${key}`; // legacy service_role JWT
  return h;
}

export async function rpc(name, args = {}) {
  const res = await fetch(`${SUPABASE_URL()}/rest/v1/rpc/${name}`, { method: "POST", headers: serviceHeaders(), body: JSON.stringify(args) });
  if (!res.ok) throw new HttpError(500, `database: ${name} ${res.status} ${await res.text()}`);
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

// The signed-in learner, from the access token the app sends.
export async function currentUser(req) {
  const auth = req.headers.get("Authorization") || "";
  if (!/^Bearer\s+\S+/.test(auth)) throw new HttpError(401, "Sign in first.");
  const res = await fetch(`${SUPABASE_URL()}/auth/v1/user`, { headers: { Authorization: auth, apikey: PUBLIC_KEY() } });
  if (!res.ok) throw new HttpError(401, "Sign in first.");
  const user = await res.json();
  if (!user?.id) throw new HttpError(401, "Sign in first.");
  return user;
}

// A setting from the function's secrets (BERKUT_SITE_URL), or else from
// berkut_billing_settings (site_url), so plain settings need no dashboard step.
// Read fresh on every request: the launch switches must take effect at once.
export async function setting(name) {
  if (env(name)) return env(name);
  const key = name.replace(/^BERKUT_/, "").toLowerCase();
  return (await rpc("berkut_billing_setting", { p_key: key })) || "";
}
