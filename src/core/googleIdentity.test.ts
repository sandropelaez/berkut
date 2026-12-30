import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import { createNonce } from "./googleIdentity";

describe("createNonce", () => {
  it("gives Google the SHA-256 hex of the raw nonce Supabase gets", async () => {
    const { raw, hashed } = await createNonce();
    expect(raw).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(hashed).toBe(createHash("sha256").update(raw).digest("hex"));
  });

  it("is different every time", async () => {
    const a = await createNonce();
    const b = await createNonce();
    expect(a.raw).not.toBe(b.raw);
  });
});
