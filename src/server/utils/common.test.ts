import fs from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import type { Client, Settings, Site } from "~/generated/prisma/client";
import { compute_hash, generateCIDR, generateClientConfig, generateWgServerConfig } from "./common";
import { ClientConfigType } from "./types";

test("generateCIDR should place site and device ids in the last two octets", () => {
  expect(generateCIDR("172.16.0.0/16", 1, 1)).toBe("172.16.1.1/16");
  expect(generateCIDR("172.16.0.0/16", 10, 5)).toBe("172.16.10.5/16");
});

test("generateCIDR should apply mask override", () => {
  expect(generateCIDR("172.16.0.0/16", 2, 0, "24")).toBe("172.16.2.0/24");
  expect(generateCIDR("172.16.0.0/16", 2, 7, "32")).toBe("172.16.2.7/32");
});

const settings = [{ name: "wg_network", value: "10.13.0.0/16" }] as Settings[];

function makeSite(overrides: Partial<Site> = {}): Site {
  return {
    DNS: null,
    endpointAddress: "hub.example.com:51820",
    id: 1,
    listenPort: 51820,
    localAddresses: "192.168.1.0/24",
    name: "hub",
    piholeDNS: null,
    postDown: null,
    postUp: null,
    privateKey: "SITE-PRIVATE-KEY-MUST-NOT-LEAK",
    publicKey: "hubPublicKey",
    ...overrides,
  } as Site;
}

test("site config is rendered without a PrivateKey line, even when the site still has one stored", () => {
  const config = generateWgServerConfig(settings, makeSite(), [], []);

  expect(config).not.toMatch(/PrivateKey/);
  expect(config).not.toContain("SITE-PRIVATE-KEY-MUST-NOT-LEAK");
  expect(config).toContain("[Interface]");
});

test("site config renders for an enrolled site whose private key has been nulled", () => {
  const config = generateWgServerConfig(settings, makeSite({ privateKey: null }), [], []);

  expect(config).toContain("[Interface]\nAddress = 10.13.1.1/16\nListenPort = 51820");
});

const PRESHARED_KEY = "cHJlc2hhcmVkS2V5QUFBQUFBQUFBQUFBQUFBQUFBQUE=";

test("site config puts a peer's preshared key right after its public key, for site and client peers", () => {
  const cabin = makeSite({ id: 2, name: "cabin", publicKey: "cabinPublicKey" });
  const laptop = { id: 1, name: "laptop", presharedKey: PRESHARED_KEY, publicKey: "laptopPublicKey" } as Client;

  const config = generateWgServerConfig(settings, makeSite(), [{ ...cabin, presharedKey: PRESHARED_KEY }], [laptop]);

  expect(config).toContain(`PublicKey = cabinPublicKey\nPresharedKey = ${PRESHARED_KEY}\nEndpoint = `);
  expect(config).toContain(`PublicKey = laptopPublicKey\nPresharedKey = ${PRESHARED_KEY}\nAllowedIPs = `);
});

test("site config has no PresharedKey line for peers without a key", () => {
  const cabin = makeSite({ id: 2, name: "cabin", publicKey: "cabinPublicKey" });
  const laptop = { id: 1, name: "laptop", presharedKey: null, publicKey: "laptopPublicKey" } as Client;

  const config = generateWgServerConfig(settings, makeSite(), [{ ...cabin, presharedKey: null }], [laptop]);

  expect(config).not.toContain("PresharedKey");
});

test.each([
  [PRESHARED_KEY, `PublicKey = hubPublicKey\nPresharedKey = ${PRESHARED_KEY}\nAllowedIPs = `],
  [null, "PublicKey = hubPublicKey\nAllowedIPs = "],
])("client config with preshared key %s", (presharedKey, peerLines) => {
  const laptop = { id: 1, presharedKey, privateKey: "laptopPrivateKey" } as Client;

  const config = generateClientConfig(settings, makeSite(), laptop, ClientConfigType.localOnly);

  expect(config).toContain(peerLines);
});

const fixturesDir = path.resolve(__dirname, "../../../protocol/fixtures");
const readFixture = (name: string) => fs.readFileSync(path.join(fixturesDir, name), "utf8");

function renderFixtureConfig() {
  const input = JSON.parse(readFixture("site-config.input.json")) as {
    clients: Client[];
    otherSites: Site[];
    settings: Settings[];
    site: Site;
  };
  return generateWgServerConfig(input.settings, input.site, input.otherSites, input.clients);
}

test("site config rendering matches the shared protocol fixture byte-for-byte", () => {
  expect(renderFixtureConfig()).toBe(readFixture("site-config.conf"));
});

test("config hash is the sha256 hex digest of the rendered key-less config, matching the shared fixture", () => {
  expect(compute_hash(renderFixtureConfig())).toBe(readFixture("site-config.sha256"));
});

test("config hash is stable across renders and sensitive to any byte change", () => {
  expect(compute_hash(renderFixtureConfig())).toBe(compute_hash(renderFixtureConfig()));
  expect(compute_hash(`${renderFixtureConfig()} `)).not.toBe(compute_hash(renderFixtureConfig()));
});

test("config hash covers non-ASCII text as UTF-8 bytes", () => {
  // sha256 of the UTF-8 bytes of "zażółć" (computed independently with sha256sum)
  expect(compute_hash("zażółć")).toBe("7eefe5e3046c86cec19ce1215e0a04724124d948468005a1ebc4adf2643bea13");
});
