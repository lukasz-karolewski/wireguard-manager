import { describe, expect, test } from "vitest";
import { generateCredential, hashCredential } from "./credential";
import { bootstrapBundleSchema } from "./protocol";

describe("agent credential", () => {
  test("generateCredential issues a wga_ token in the protocol format, unique per call", () => {
    const first = generateCredential();
    const second = generateCredential();

    expect(first).toMatch(/^wga_[A-Za-z0-9_-]{43}$/);
    expect(bootstrapBundleSchema.shape.credential.safeParse(first).success).toBe(true);
    expect(first).not.toBe(second);
  });

  test("hashCredential returns the sha256 lowercase hex digest", () => {
    // echo -n "wga_3q2-7wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" | sha256sum
    expect(hashCredential("wga_3q2-7wAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")).toBe(
      "6a1ac3b3d004c952a9dc872d564225d193597647b770302576d0ab5d77f0a860",
    );
  });
});
