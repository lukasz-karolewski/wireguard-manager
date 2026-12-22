import { hashCredential } from "../credential";
import type { FakeAgentWorld } from "./fake-db";
import { readFixture, readJsonFixture } from "./fixtures";

export const HUB_CREDENTIAL = "wga_aHViQ3JlZGVudGlhbEFBQUFBQUFBQUFBQUFBQUFBQUFBQUE";
export const CABIN_CREDENTIAL = "wga_Y2FiaW5DcmVkZW50aWFsQUFBQUFBQUFBQUFBQUFBQUFBQUE";
/** Tunnel addresses for wg_network 10.13.0.0/16: `<net>.<siteId>.1`. */
export const HUB_TUNNEL_IP = "10.13.1.1";
export const CABIN_TUNNEL_IP = "10.13.2.1";
/** The fixture release (`release.response.json`, id 42) belongs to the hub (site 1). */
export const HUB_RELEASE_ID = 42;
/** What the failed / rolled-back status fixtures report as still running on the hub. */
export const HUB_PREVIOUS_RELEASE_ID = 41;
export const CABIN_RELEASE_ID = 43;

const agent = (id: number, siteId: number, credential: string) => ({
  appliedHash: null,
  appliedReleaseId: null,
  autoUpdate: false,
  connected: false,
  credentialHash: hashCredential(credential),
  driftDetected: false,
  id,
  lastApplyAt: null,
  lastApplyError: null,
  lastApplyStatus: null,
  lastSeenAt: null,
  peerStatus: null,
  revokedAt: null as Date | null,
  siteId,
  version: null,
});

const release = (id: number, siteId: number, data: string, hash: string, status = "pending") => ({
  appliedAt: null as Date | null,
  data,
  hash,
  id,
  SiteId: siteId,
  status,
});

/** Hub (site 1) and cabin (site 2), each with an enrolled agent; the hub's release 42 is the fixture release. */
export function seedAgentWorld(): FakeAgentWorld {
  const fixtureRelease = readJsonFixture<{ config: string; hash: string }>("release.response.json");
  return {
    agents: [agent(1, 1, HUB_CREDENTIAL), agent(2, 2, CABIN_CREDENTIAL)],
    releases: [
      release(HUB_PREVIOUS_RELEASE_ID, 1, fixtureRelease.config, "0".repeat(64), "applied"),
      release(HUB_RELEASE_ID, 1, fixtureRelease.config, fixtureRelease.hash),
      release(CABIN_RELEASE_ID, 2, readFixture("site-config.conf").replace("hub", "cabin"), "1".repeat(64)),
    ],
    settings: [{ name: "wg_network", value: "10.13.0.0/16" }],
    sites: [
      { id: 1, interfaceName: "wg0" },
      { id: 2, interfaceName: "wg0" },
    ],
  };
}

/** An agent API request as it reaches a route handler: Next.js puts the TCP peer in `x-forwarded-for`. */
export function agentRequest(
  url: string,
  { credential, ip, ...init }: RequestInit & { credential?: string; ip?: string } = {},
): Request {
  const headers = new Headers(init.headers);
  if (credential) headers.set("authorization", `Bearer ${credential}`);
  if (ip) headers.set("x-forwarded-for", ip);
  return new Request(new URL(url, "http://10.13.1.1:8888"), { ...init, headers });
}
