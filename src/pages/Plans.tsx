import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Button, Icon, Loader } from "@/components/ui";
import { useAuth } from "@/core/useAuth";
import { goToBilling, planActive, useMyPlan } from "@/core/billing";
import { PLAN_LIST, PLAN_NAMES, SUPPORT_INFO, formatPrice, type PlanId } from "@/core/plans";
import { useContentStore } from "@/store/useContentStore";

// Berkut Plus: the plan page. Before launch (sales_open off) nothing can be
// bought and the buttons read "Coming soon"; Berkut admins can still try
// Stripe's test checkout. The billing function enforces the same rule.
export default function Plans() {
  const [params] = useSearchParams();
  const welcome = params.get("welcome") === "1";
  const thanks = params.get("thanks") === "1";
  const { role, loading: authLoading } = useAuth();
  const { plan, loading, reload } = useMyPlan();
  const status = useContentStore((s) => s.status);
  const loadCourse = useContentStore((s) => s.loadCourse);
  const paywall = useContentStore((s) => s.paywall);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (status === "idle") loadCourse();
  }, [status, loadCourse]);

  // Back from Stripe: the webhook may take a few seconds to record the plan.
  const waiting = welcome && !planActive(plan);
  useEffect(() => {
    if (!waiting) return;
    let tries = 0;
    const t = setInterval(() => {
      if (++tries > 12) clearInterval(t);
      else reload();
    }, 2500);
    return () => clearInterval(t);
    // reload changes identity every render; the interval only needs `waiting`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting]);

  const isAdmin = role === "admin" || role === "super_admin";
  const canBuy = paywall.sales_open || isAdmin;
  const active = planActive(plan);

  async function go(action: "checkout" | "portal", id?: PlanId | "support") {
    setError(null);
    setBusy(id ?? action);
    try {
      await goToBilling(action, id);
    } catch (e: any) {
      setError(e?.message ?? "Payments aren't working right now.");
      setBusy(null);
    }
  }

  if (loading || authLoading) return <Loader />;

  return (
    <div className="mx-auto max-w-content px-6 py-6 space-y-6">
      <div className="space-y-2">
        <h1 className="text-title-lg">Berkut Plus</h1>
        <p className="text-lede text-berkut-ink-muted">
          Every unit, from your first words to telling stories, on every device.
        </p>
      </div>

      {welcome && (
        <div className="card space-y-2" role="status">
          <h2 className="text-title-sm">{active ? "Welcome to Berkut Plus" : "Thank you, we're setting up your plan"}</h2>
          <p className="text-small text-berkut-ink-muted">
            {active ? "Every lesson is open to you now." : "This takes a few seconds. The page updates by itself."}
          </p>
          {active && (
            <Link to="/" className="btn-primary px-5 inline-flex">
              Back to your path
            </Link>
          )}
        </div>
      )}

      {thanks && (
        <div className="card space-y-2" role="status">
          <h2 className="text-title-sm">Thank you for supporting Berkut</h2>
          <p className="text-small text-berkut-ink-muted">Your payment goes into making more and better lessons.</p>
        </div>
      )}

      {active && plan ? (
        <section className="card space-y-4">
          <div className="flex items-center gap-3">
            <Icon name="check" />
            <h2 className="text-title-sm">{PLAN_NAMES[plan.plan] ?? "Berkut Plus"}</h2>
          </div>
          <p className="text-small text-berkut-ink-muted">{renewalLine(plan.current_period_end, plan.cancel_at_period_end, plan.status)}</p>
          {plan.plan !== "comp" && (
            <Button variant="secondary" block disabled={busy !== null} onClick={() => go("portal")}>
              {busy === "portal" ? "Opening…" : "Manage or cancel"}
            </Button>
          )}
        </section>
      ) : (
        <>
          {!paywall.sales_open && (
            <p className="text-small text-berkut-ink-muted">
              {isAdmin
                ? "Berkut Plus isn't on sale yet. As an admin you can try Stripe's test checkout (card 4242 4242 4242 4242)."
                : paywall.on
                  ? "Berkut Plus is coming soon."
                  : "Berkut Plus is coming soon. Every lesson is free until then."}
            </p>
          )}
          <ul className="space-y-3">
            {PLAN_LIST.filter((p) => p.id !== "founding" || paywall.founding_open).map((p) => (
              <li key={p.id} className="card space-y-3">
                <div className="flex items-baseline justify-between gap-3">
                  <h2 className="text-title-sm">{p.title}</h2>
                  <span className="text-label">{formatPrice(p.amount, p.interval)}</span>
                </div>
                <p className="text-small text-berkut-ink-muted">{p.note}</p>
                {canBuy ? (
                  <Button
                    variant={p.id === "monthly" ? "secondary" : "primary"}
                    block
                    disabled={busy !== null}
                    onClick={() => go("checkout", p.id)}
                  >
                    {busy === p.id ? "Opening checkout…" : `Choose ${p.title.toLowerCase()}`}
                  </Button>
                ) : (
                  <Button variant="secondary" block disabled>
                    Coming soon
                  </Button>
                )}
              </li>
            ))}
          </ul>
          <p className="text-caption text-berkut-ink-muted">
            Payments are handled by Stripe; Berkut never sees your card. You can cancel any time, and your plan runs to
            the end of the period you paid for. See the <Link to="/terms" className="underline">terms</Link>.
          </p>
        </>
      )}

      <section className="card space-y-3">
        <h2 className="text-title-sm">Support Berkut</h2>
        <p className="text-small text-berkut-ink-muted">
          Want to help Berkut grow? Pay any amount from {formatPrice(SUPPORT_INFO.minimum)}, once, and it goes into new
          lessons and audio. It doesn't unlock anything or renew, and it isn't a tax-deductible donation.
        </p>
        {canBuy ? (
          <Button variant="secondary" block disabled={busy !== null} onClick={() => go("checkout", "support")}>
            {busy === "support" ? "Opening checkout…" : "Choose an amount"}
          </Button>
        ) : (
          <Button variant="secondary" block disabled>
            Coming soon
          </Button>
        )}
      </section>

      {error && (
        <p className="text-small text-berkut-danger" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function renewalLine(end: string | null, cancelling: boolean, status: string): string {
  if (status === "past_due") return "Your last payment didn't go through. Stripe will try again; you can update your card under Manage.";
  if (!end) return "No end date.";
  const date = new Date(end).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
  return cancelling ? `Ends on ${date}. It won't renew.` : `Renews on ${date}.`;
}
