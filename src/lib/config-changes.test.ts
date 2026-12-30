// @vitest-environment node
import { describe, expect, test } from "vitest";

import type { Client, Settings, Site } from "~/generated/prisma/client";
import { generateWgServerConfig } from "~/server/utils/common";
import { describeConfigChanges, findPresharedKey } from "./config-changes";

const settings = [{ name: "wg_network", value: "172.16.0.0/16" }] as Settings[];
const hub = { id: 1, listenPort: 51_820, name: "Hub" } as Site;
const cabin = { endpointAddress: "cabin.example.com:51820", id: 2, name: "Cabin", publicKey: "cabin-key" } as Site;
const laptop = { id: 1, name: "Laptop", publicKey: "laptop-key" } as Client;
const phone = { id: 2, name: "Phone", publicKey: "phone-key" } as Client;

// Rendered by the real generator, so the parser is tested against the format it has to read.
const render = (site: Site, sites: Site[], clients: Client[]) => generateWgServerConfig(settings, site, sites, clients);
const base = render(hub, [cabin], [laptop]);
const unchanged = { added: [], interfaceChanged: false, removed: [], updated: [] };

describe("describeConfigChanges", () => {
  test("reports nothing for identical configs", () => {
    expect(describeConfigChanges(base, base)).toEqual(unchanged);
  });

  test("names added peers", () => {
    const next = render(hub, [cabin], [laptop, phone]);

    expect(describeConfigChanges(base, next)).toEqual({ ...unchanged, added: ["Phone"] });
  });

  test("names removed peers, sites without their prefix", () => {
    const next = render(hub, [], [laptop]);

    expect(describeConfigChanges(base, next)).toEqual({ ...unchanged, removed: ["Cabin"] });
  });

  test("names a peer whose settings changed", () => {
    const next = render(hub, [{ ...cabin, endpointAddress: "new.example.com:51820" }], [laptop]);

    expect(describeConfigChanges(base, next)).toEqual({ ...unchanged, updated: ["Cabin"] });
  });

  test("counts a new key for the same peer as an update, not a removal and an addition", () => {
    const next = render(hub, [cabin], [{ ...laptop, publicKey: "new-laptop-key" }]);

    expect(describeConfigChanges(base, next)).toEqual({ ...unchanged, updated: ["Laptop"] });
  });

  test("flags a change to the site's own interface", () => {
    const next = render({ ...hub, listenPort: 51_821 }, [cabin], [laptop]);

    expect(describeConfigChanges(base, next)).toEqual({ ...unchanged, interfaceChanged: true });
  });

  test("lists every peer as added when nothing was deployed", () => {
    expect(describeConfigChanges("", base).added).toEqual(["Cabin", "Laptop"]);
  });
});

describe("findPresharedKey", () => {
  const config = render(hub, [cabin], [{ ...laptop, presharedKey: "laptop-psk=" }]);

  test.each([
    ["the peer's key", "laptop-key", "laptop-psk="],
    ["null for a peer without one", "cabin-key", null],
    ["undefined for a peer not in the config", "phone-key", undefined],
    ["undefined for a peer without a public key", null, undefined],
  ])("returns %s", (_case, publicKey, expected) => {
    expect(findPresharedKey(config, publicKey)).toBe(expected);
  });
});
