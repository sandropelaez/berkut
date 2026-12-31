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
  { id: "yearly", title: "Yearly", amount: 1900, interval: "year", note: "Every unit, all year." },
  { id: "monthly", title: "Monthly", amount: 299, interval: "month", note: "Cancel any time." },
  {
    id: "founding",
    title: "Founding member",
    amount: 900,
    interval: "year",
    note: "For early members: the yearly plan for less than half, and you keep this price for as long as you stay subscribed.",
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


/** The one-time support payment: the learner picks the amount on Stripe's page. */
export const SUPPORT_INFO = { minimum: 200, preset: 500, maximum: 50000 };
