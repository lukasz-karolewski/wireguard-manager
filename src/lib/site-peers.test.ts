import { describe, expect, test } from "vitest";

import { mergePeers } from "./site-peers";

const expected = {
  address: "172.16.1.2",
  deployed: true,
  enabled: true,
  id: 7,
  kind: "client" as const,
  name: "Laptop",
  publicKey: "laptop-key",
};
const reported = {
  active: false,
  endpoint: "203.0.113.7:51820",
  latestHandshake: new Date("2026-12-11T11:00:00Z"),
  name: "Laptop",
  publicKey: "laptop-key",
  rxBytes: 10,
  txBytes: 20,
};

describe("mergePeers", () => {
  test("joins a configured peer with what the agent reports for its key", () => {
    expect(mergePeers([expected], [reported])).toEqual([
      {
        address: "172.16.1.2",
        enabled: true,
        endpoint: "203.0.113.7:51820",
        href: "/clients/7",
        key: "client-7",
        kind: "client",
        latestHandshake: reported.latestHandshake,
        name: "Laptop",
        rxBytes: 10,
        state: "idle",
        txBytes: 20,
      },
    ]);
  });

  test.each([
    ["active", { active: true }],
    ["idle", {}],
    ["never", { latestHandshake: null }],
  ])("is %s according to the agent's report", (state, overrides) => {
    const [peer] = mergePeers([expected], [{ ...reported, ...overrides }]);

    expect(peer?.state).toBe(state);
  });

  test.each([
    ["no_key", { deployed: false, publicKey: null }],
    ["not_deployed", { deployed: false }],
    ["unknown", { deployed: true }],
  ])("is %s when the agent reports nothing for it", (state, overrides) => {
    const [peer] = mergePeers([{ ...expected, ...overrides }], []);

    expect(peer?.state).toBe(state);
  });

  test("keeps a reported peer that is no longer configured, named by its key if unknown", () => {
    const [peer] = mergePeers([], [{ ...reported, name: null, publicKey: "stray-key" }]);

    expect(peer).toMatchObject({ address: null, href: null, kind: "other", name: "stray-key", state: "removed" });
  });

  test("sorts peers by name", () => {
    const peers = mergePeers([expected, { ...expected, id: 8, name: "Desktop", publicKey: "desktop-key" }], []);

    expect(peers.map((peer) => peer.name)).toEqual(["Desktop", "Laptop"]);
  });
});
