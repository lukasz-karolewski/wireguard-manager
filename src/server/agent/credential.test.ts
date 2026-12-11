import { describe, expect, test } from "vitest";
import { generateCredential, hashCredential } from "./credential";
import { bootstrapBundleSchema } from "./protocol";

describe("agent credential", () => {
  test("generates a wga_ credential of 43 base64url chars, accepted by the bootstrap bundle schema", () => {
    const credential = generateCredential();
    expect(credential).toMatch(/^wga_[A-Za-z0-9_-]{43}$/);
    expect(bootstrapBundleSchema.shape.credential.safeParse(credential).success).toBe(true);
  });

  test("generates a different credential every time", () => {
    expect(generateCredential()).not.toBe(generateCredential());
  });

  test("hashes a credential to its sha256 lowercase hex digest", () => {
    // echo -n "wga_test" | sha256sum
    expect(hashCredential("wga_test")).toBe("6262888b152a73d8a405055cfc8f000321366af81bf4a89eb9a0ea069551e6c9");
  });
});
