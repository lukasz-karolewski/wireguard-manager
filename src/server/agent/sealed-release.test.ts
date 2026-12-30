// @vitest-environment node
import crypto from "node:crypto";
import { describe, expect, test } from "vitest";

import type { ReleaseResponse, SealedReleaseRequest, SealedReleaseResponse } from "./protocol";
import { importEncapsulationKey, sealRelease } from "./sealed-release";
import { readFixture, readJsonFixture } from "./testing/fixtures";

/** DER header that turns the fixture's 64-byte ML-KEM-1024 seed into the PKCS #8 form Node imports. */
const PKCS8_SEED_HEADER = Buffer.from("3054020100300b060960864801650304040304428040", "hex");

const release = readJsonFixture<ReleaseResponse>("release.response.json");
const { encapsulationKey } = readJsonFixture<SealedReleaseRequest>("sealed-release.request.json");
const decapsulationKey = crypto.createPrivateKey({
  format: "der",
  key: Buffer.concat([PKCS8_SEED_HEADER, Buffer.from(readFixture("sealed-release.seed.txt").trim(), "base64")]),
  type: "pkcs8",
});

/** Opens a sealed release the way docs/agent-protocol.md has the agent do it. */
function open({ kemCiphertext, nonce, sealed }: SealedReleaseResponse, releaseId: number): unknown {
  const secret = crypto.decapsulate(decapsulationKey, Buffer.from(kemCiphertext, "base64"));
  const key = Buffer.from(crypto.hkdfSync("sha256", secret, "", "wireguard-manager sealed release v1", 32));
  const data = Buffer.from(sealed, "base64");
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(nonce, "base64"));
  decipher.setAAD(Buffer.from(String(releaseId)));
  decipher.setAuthTag(data.subarray(-16));
  return JSON.parse(Buffer.concat([decipher.update(data.subarray(0, -16)), decipher.final()]).toString("utf8"));
}

const seal = () => sealRelease(release, importEncapsulationKey(encapsulationKey));

describe("sealed releases", () => {
  test("the response fixture opens to the release response fixture", () => {
    const sealed = readJsonFixture<SealedReleaseResponse>("sealed-release.response.json");

    expect(open(sealed, release.releaseId)).toEqual(release);
  });

  test("a freshly sealed release opens to the release", () => {
    expect(open(seal(), release.releaseId)).toEqual(release);
  });

  test("sealing the same release twice shares no output", () => {
    const first = seal();
    const second = seal();

    expect(second.kemCiphertext).not.toBe(first.kemCiphertext);
    expect(second.nonce).not.toBe(first.nonce);
    expect(second.sealed).not.toBe(first.sealed);
  });

  test("does not open as another release", () => {
    expect(() => open(seal(), release.releaseId + 1)).toThrow();
  });

  test.each([
    ["is empty", Buffer.alloc(0)],
    ["has the wrong length", Buffer.alloc(1184)],
    ["has the right length but is not a key", Buffer.alloc(1568, 0xff)],
  ])("refuses an encapsulation key that %s", (_case, bytes) => {
    expect(() => importEncapsulationKey(bytes.toString("base64"))).toThrow();
  });
});
