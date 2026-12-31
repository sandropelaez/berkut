import { beforeEach, describe, expect, it, vi } from "vitest";

// What berkut_lesson_access answers, per user id (null: anyone).
let access: Record<string, string> = {};
let signedIn: string | null = null;

// A tiny stand-in for supabase-js query chains: every call returns the chain,
// and awaiting it (or maybeSingle) gives canned rows.
function chain(rows: any) {
  const c: any = {};
  for (const m of ["select", "eq", "neq", "in", "order"]) c[m] = () => c;
  c.maybeSingle = async () => ({ data: Array.isArray(rows) ? rows[0] ?? null : rows });
  c.then = (ok: any) => ok({ data: rows });
  return c;
}

vi.mock("./_lib/supabase.js", () => ({
  adminClient: () => ({
    from: (t: string) => chain(t === "lessons" ? { id: "u5-l1", unit_id: "u5" } : []),
    rpc: async (name: string, args: any) =>
      name === "berkut_lesson_access" ? { data: access[args.p_user_id ?? "anyone"] ?? null, error: null } : { data: null, error: null },
  }),
  userClient: () => ({
    auth: { getUser: async () => (signedIn ? { data: { user: { id: signedIn } }, error: null } : { data: null, error: new Error("no") }) },
  }),
  getBearer: (req: any) => {
    const v = req.headers.authorization as string | undefined;
    return v?.startsWith("Bearer ") ? v.slice(7) : null;
  },
}));

const { default: handler } = await import("./content");

function call(headers: Record<string, string> = {}) {
  const out: any = { status: 0, headers: {} as Record<string, string>, body: null };
  const res: any = {
    status(c: number) { out.status = c; return res; },
    setHeader(k: string, v: string) { out.headers[k.toLowerCase()] = v; return res; },
    json(b: unknown) { out.body = b; return res; },
    send(b: unknown) { out.body = b; return res; },
    end() { return res; },
  };
  return Promise.resolve(handler({ method: "GET", headers, query: { action: "lesson", id: "u5-l1" } }, res)).then(() => out);
}

describe("lesson paywall", () => {
  beforeEach(() => {
    access = {};
    signedIn = null;
  });

  it("serves every lesson, edge-cached, while the paywall is off", async () => {
    access = { anyone: "open" };
    const r = await call();
    expect(r.status).toBe(200);
    expect(r.headers["cache-control"]).toMatch(/^public, s-maxage=/);
  });

  it("refuses a paid lesson without a plan, and never caches the refusal", async () => {
    access = { anyone: "locked", bob: "locked" };
    expect((await call()).status).toBe(402);
    signedIn = "bob";
    const r = await call({ authorization: "Bearer t" });
    expect(r.status).toBe(402);
    expect(r.body).toEqual({ error: "plan_required" });
    expect(r.headers["cache-control"]).toBe("private, no-store");
  });

  it("serves a paid lesson to a learner with a plan, privately", async () => {
    access = { anyone: "locked", alice: "plan" };
    signedIn = "alice";
    const r = await call({ authorization: "Bearer t" });
    expect(r.status).toBe(200);
    expect(r.headers["cache-control"]).toBe("private, no-store");
  });

  it("treats a bad token as no plan", async () => {
    access = { anyone: "locked" };
    expect((await call({ authorization: "Bearer junk" })).status).toBe(402);
  });
});
