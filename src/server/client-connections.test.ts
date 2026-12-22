import { describe, expect, test, vi } from "vitest";

import { loadClientConnections } from "./client-connections";

vi.mock("server-only", () => ({}));

const CLIENT_ID = 4;
const KEY = "ewGJcV0JRgH3IZ1DBo7gpNETPA0WEuOAzSVaT86iMDE=";
const DEPLOYED = `[Peer]\nPublicKey = ${KEY}\n`;

const secondsAgo = (seconds: number) => Math.floor(Date.now() / 1000) - seconds;
const report = (latestHandshake: number) => ({
  endpoint: "203.0.113.9:40000",
  latestHandshake,
  publicKey: KEY,
  rxBytes: 10,
  txBytes: 20,
});
const agent = (peers: unknown[], overrides: { connected?: boolean; revokedAt?: Date | null } = {}) => ({
  connected: true,
  peerStatus: peers,
  revokedAt: null,
  siteId: 1,
  ...overrides,
});

interface Fake {
  agents?: ReturnType<typeof agent>[];
  linked?: number[];
  releases?: { data: string; SiteId: number }[];
  wgNetwork?: string | null;
}

function load({
  agents = [],
  linked = [1],
  releases = [{ data: DEPLOYED, SiteId: 1 }],
  wgNetwork = "172.16.0.0/16",
}: Fake = {}) {
  const db = {
    agent: { findMany: vi.fn().mockResolvedValue(agents) },
    client: {
      findUniqueOrThrow: vi.fn().mockResolvedValue({ publicKey: KEY, sites: linked.map((id) => ({ id })) }),
    },
    release: { findMany: vi.fn().mockResolvedValue(releases) },
    settings: { findUnique: vi.fn().mockResolvedValue(wgNetwork ? { value: wgNetwork } : null) },
  };
  return loadClientConnections(db as unknown as Parameters<typeof loadClientConnections>[0], CLIENT_ID);
}

describe("loadClientConnections", () => {
  test("reports not_deployed for a linked site whose release lacks the client", async () => {
    const connections = await load({ releases: [{ data: "[Interface]\n", SiteId: 1 }] });

    expect(connections).toEqual([expect.objectContaining({ siteId: 1, state: "not_deployed" })]);
  });

  test("reports active with the agent's figures for a recent handshake", async () => {
    const handshake = secondsAgo(30);

    const connections = await load({ agents: [agent([report(handshake)])] });

    expect(connections).toEqual([
      {
        address: "172.16.1.5",
        endpoint: "203.0.113.9:40000",
        latestHandshake: new Date(handshake * 1000),
        rxBytes: 10,
        siteId: 1,
        state: "active",
        txBytes: 20,
      },
    ]);
  });

  test.each([
    ["idle", "the last handshake is old", secondsAgo(3600)],
    ["never", "there was no handshake", 0],
  ])("reports %s when %s", async (state, _when, handshake) => {
    const [connection] = await load({ agents: [agent([report(handshake)])] });

    expect(connection?.state).toBe(state);
  });

  test("reports unknown for a deployed client the agent says nothing about", async () => {
    const [connection] = await load();

    expect(connection).toMatchObject({ endpoint: null, latestHandshake: null, state: "unknown" });
  });

  test("reports removed for an unlinked client still in the site's release", async () => {
    const connections = await load({ linked: [] });

    expect(connections).toEqual([expect.objectContaining({ siteId: 1, state: "removed" })]);
  });

  test("leaves out sites that neither link nor still accept the client", async () => {
    const connections = await load({
      agents: [{ ...agent([]), siteId: 3 }],
      releases: [
        { data: DEPLOYED, SiteId: 1 },
        { data: "[Interface]\n", SiteId: 2 },
      ],
    });

    expect(connections.map(({ siteId }) => siteId)).toEqual([1]);
  });

  test("has no address while wg_network is not configured", async () => {
    const [connection] = await load({ wgNetwork: null });

    expect(connection?.address).toBeNull();
  });

  test.each([
    ["disconnected", { connected: false }],
    ["revoked", { revokedAt: new Date() }],
  ])("never reports active when the agent is %s", async (_name, overrides) => {
    const [connection] = await load({ agents: [agent([report(secondsAgo(30))], overrides)] });

    expect(connection?.state).toBe("idle");
  });
});
