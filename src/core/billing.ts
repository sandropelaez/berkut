import { useEffect, useState } from "react";
import { getSupabase } from "./supabase";
import type { PlanId } from "./plans";

export interface MyPlan {
  plan: string;
  status: string;
  current_period_end: string | null;
  cancel_at_period_end: boolean;
}

/** Does this plan row give access now? (Mirrors berkut_user_has_plan in the database.) */
export function planActive(p: MyPlan | null, now = Date.now()): boolean {
  if (!p || !["active", "trialing", "past_due"].includes(p.status)) return false;
  if (!p.current_period_end) return true;
  return Date.parse(p.current_period_end) > now - 3 * 24 * 3600 * 1000;
}

/** The signed-in learner's Berkut Plus plan (row-level security: their own only). */
export async function fetchMyPlan(): Promise<MyPlan | null> {
  const sb = getSupabase();
  if (!sb) return null;
  const { data: auth } = await sb.auth.getSession();
  const userId = auth.session?.user.id;
  if (!userId) return null;
  const { data, error } = await sb
    .from("berkut_subscriptions")
    .select("plan, status, current_period_end, cancel_at_period_end")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) return null;
  return (data as MyPlan | null) ?? null;
}

export function useMyPlan(): { plan: MyPlan | null; loading: boolean; reload: () => void } {
  const [state, setState] = useState<{ plan: MyPlan | null; loading: boolean }>({ plan: null, loading: true });
  const [n, setN] = useState(0);
  useEffect(() => {
    let live = true;
    fetchMyPlan().then((plan) => live && setState({ plan, loading: false }));
    return () => {
      live = false;
    };
  }, [n]);
  return { ...state, reload: () => setN((x) => x + 1) };
}

/**
 * Asks the billing function for a Stripe page (Checkout or the customer
 * portal) and goes there. Throws with a message for the learner.
 */
export async function goToBilling(action: "checkout" | "portal", plan?: PlanId | "support"): Promise<void> {
  const sb = getSupabase();
  const base = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const anon = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;
  if (!sb || !base || !anon) throw new Error("Payments aren't available here.");
  const { data: auth } = await sb.auth.getSession();
  const token = auth.session?.access_token;
  if (!token) throw new Error("Sign in first.");
  const res = await fetch(`${base}/functions/v1/berkut-billing/${action}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, apikey: anon, "Content-Type": "application/json" },
    body: JSON.stringify(plan === "support" ? { kind: "support" } : plan ? { plan } : {}),
  });
  const body = (await res.json().catch(() => ({}))) as { url?: string; error?: string };
  if (!res.ok || !body.url) throw new Error(body.error || "Payments aren't working right now.");
  // Only ever Stripe's own pages.
  if (!/^https:\/\/(checkout|billing)\.stripe\.com\//.test(body.url)) throw new Error("Payments aren't working right now.");
  window.location.assign(body.url);
}
