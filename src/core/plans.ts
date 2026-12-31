// Berkut Plus prices as the Plans page shows them. The server's copy, which
// Stripe charges, is PLANS in supabase/functions/_shared/billing.js; a unit
// test (plans.test.ts) fails if the two drift apart.

export type PlanId = "monthly" | "yearly" | "founding";

export interface PlanInfo {
  id: PlanId;
  title: string;
  /** US cents, per interval. */
  amount: number;
  interval: "month" | "year";
  note: string;
}

export const PLAN_LIST: PlanInfo[] = [
  { id: "yearly", title: "Yearly", amount: 3900, interval: "year", note: "Every unit, all year." },
  { id: "monthly", title: "Monthly", amount: 599, interval: "month", note: "Cancel any time." },
  {
    id: "founding",
    title: "Founding member",
    amount: 1900,
    interval: "year",
    note: "The yearly plan at half price, kept for as long as you stay. For learners who join at launch.",
  },
];

/** The plan names stored in berkut_subscriptions.plan. */
export const PLAN_NAMES: Record<string, string> = {
  monthly: "Berkut Plus, monthly",
  yearly: "Berkut Plus, yearly",
  founding_yearly: "Berkut Plus, founding member",
  comp: "Berkut Plus (complimentary)",
};

export function formatPrice(cents: number, interval?: "month" | "year"): string {
  const s = `US$${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)}`;
  return interval ? `${s} a ${interval}` : s;
}

export function foundingOpen(until: string | null | undefined, now = Date.now()): boolean {
  const t = Date.parse(until ?? "");
  return Number.isFinite(t) && now < t;
}
