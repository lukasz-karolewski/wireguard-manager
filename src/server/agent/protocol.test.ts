import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { compute_hash } from "~/server/utils/common";
import {
  AGENT_API_PATHS,
  bootstrapBundleSchema,
  decodeBootstrapBundle,
  encodeBootstrapBundle,
  errorResponseSchema,
  releaseEventSchema,
  releaseResponseSchema,
  sealedReleaseRequestSchema,
  sealedReleaseResponseSchema,
  settingsEventSchema,
  statusRequestSchema,
} from "./protocol";

const fixturesDir = path.resolve(__dirname, "../../../protocol/fixtures");
const readFixture = (name: string) => fs.readFileSync(path.join(fixturesDir, name), "utf8");
const readJsonFixture = (name: string): unknown => JSON.parse(readFixture(name));

describe("agent protocol fixtures", () => {
  test("release event fixture is valid and points at the fixture config hash", () => {
    const event = releaseEventSchema.parse(readJsonFixture("event.release.json"));
    expect(event).toEqual({ hash: readFixture("site-config.sha256"), releaseId: 42 });
  });

  test("settings event fixture is valid", () => {
    expect(settingsEventSchema.parse(readJsonFixture("event.settings.json"))).toEqual({ autoUpdate: true });
  });

  test("SSE stream fixture carries the release event as its data line", () => {
    const dataLine = readFixture("events.stream.txt")
      .split("\n")
      .find((line) => line.startsWith("data: "));
    expect(releaseEventSchema.parse(JSON.parse(dataLine!.slice("data: ".length)))).toEqual(
      readJsonFixture("event.release.json"),
    );
  });

  test("release response fixture is valid and its hash is the sha256 of its config", () => {
    const release = releaseResponseSchema.parse(readJsonFixture("release.response.json"));
    expect(release.config).toBe(readFixture("site-config.conf"));
    expect(compute_hash(release.config)).toBe(release.hash);
  });

  test("sealed release request and response fixtures are valid", () => {
    expect(sealedReleaseRequestSchema.safeParse(readJsonFixture("sealed-release.request.json")).success).toBe(true);
    expect(sealedReleaseResponseSchema.safeParse(readJsonFixture("sealed-release.response.json")).success).toBe(true);
  });

  test.each([
    "status.request.applied.json",
    "status.request.failed.json",
    "status.request.rolled-back.json",
    "status.request.never-applied.json",
  ])("status request fixture %s is valid", (name) => {
    expect(statusRequestSchema.safeParse(readJsonFixture(name)).success).toBe(true);
  });

  test("error response fixture is valid", () => {
    expect(errorResponseSchema.parse(readJsonFixture("error.response.json"))).toEqual({ error: "release not found" });
  });

  test("injected config fixture differs from the key-less config only by one PrivateKey line after [Interface]", () => {
    const key = readFixture("site-private-key.txt").trim();
    expect(readFixture("site-config.injected.conf")).toBe(
      readFixture("site-config.conf").replace("[Interface]\n", `[Interface]\nPrivateKey = ${key}\n`),
    );
  });
});

describe("status request schema", () => {
  const valid = readJsonFixture("status.request.applied.json") as Record<string, unknown>;

  test("rejects an unknown apply result", () => {
    expect(statusRequestSchema.safeParse({ ...valid, applyResult: "exploded" }).success).toBe(false);
  });

  test("rejects a hash that is not 64 lowercase hex characters", () => {
    expect(statusRequestSchema.safeParse({ ...valid, appliedHash: "ABC" }).success).toBe(false);
  });

  test("rejects negative transfer counters", () => {
    const peers = [{ endpoint: null, latestHandshake: 0, publicKey: "x", rxBytes: -1, txBytes: 0 }];
    expect(statusRequestSchema.safeParse({ ...valid, peers }).success).toBe(false);
  });
});

describe("bootstrap bundle", () => {
  test("decoding the fixture bundle string yields the fixture bundle JSON", () => {
    expect(decodeBootstrapBundle(readFixture("bootstrap-bundle.txt").trim())).toEqual(
      readJsonFixture("bootstrap-bundle.json"),
    );
  });

  test("encode then decode round-trips a bundle", () => {
    const bundle = bootstrapBundleSchema.parse(readJsonFixture("bootstrap-bundle.json"));
    expect(decodeBootstrapBundle(encodeBootstrapBundle(bundle))).toEqual(bundle);
  });

  test("encoded bundle is a single line of standard base64 safe to paste into a shell", () => {
    const bundle = bootstrapBundleSchema.parse(readJsonFixture("bootstrap-bundle.json"));
    expect(encodeBootstrapBundle(bundle)).toMatch(/^[A-Za-z0-9+/]+={0,2}$/);
  });

  test("rejects a bundle with an unsupported version", () => {
    const bundle = { ...(readJsonFixture("bootstrap-bundle.json") as object), version: 2 };
    const encoded = Buffer.from(JSON.stringify(bundle)).toString("base64");
    expect(() => decodeBootstrapBundle(encoded)).toThrow();
  });

  test("rejects a bundle whose interface name starts with a dash", () => {
    const bundle = { ...(readJsonFixture("bootstrap-bundle.json") as object), interfaceName: "-wg0" };
    expect(bootstrapBundleSchema.safeParse(bundle).success).toBe(false);
  });

  test("rejects a bundle whose config contains a PrivateKey", () => {
    const fixture = readJsonFixture("bootstrap-bundle.json") as { config: string };
    const bundle = { ...fixture, config: readFixture("site-config.injected.conf") };
    expect(bootstrapBundleSchema.safeParse(bundle).success).toBe(false);
  });
});

test("agent API paths are under /api/agent", () => {
  expect(AGENT_API_PATHS).toEqual({
    events: "/api/agent/events",
    release: "/api/agent/releases/:releaseId",
    status: "/api/agent/status",
  });
});
