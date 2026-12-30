// @vitest-environment node
import { describe, expect, test } from "vitest";

import type { Client, Settings, Site } from "~/generated/prisma/client";
import { generateWgServerConfig, type PeerSite } from "~/server/utils/common";
import { bringsPresharedKeys, describeConfigChanges, findPresharedKey } from "./config-changes";

const settings = [{ name: "wg_network", value: "172.16.0.0/16" }] as Settings[];
const hub = { id: 1, listenPort: 51_820, name: "Hub" } as Site;
const cabin = { endpointAddress: "cabin.example.com:51820", id: 2, name: "Cabin", publicKey: "cabin-key" } as Site;
const laptop = { id: 1, name: "Laptop", publicKey: "laptop-key" } as Client;
const phone = { id: 2, name: "Phone", publicKey: "phone-key" } as Client;

// Rendered by the real generator, so the parser is tested against the format it has to read.
const render = (site: Site, sites: PeerSite[], clients: Client[]) =>
  generateWgServerConfig(settings, site, sites, clients);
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
  const config = render(hub, [{ ...cabin, presharedKey: "cabin-psk=" }], [laptop]);

  test.each([
    ["the site's key", { name: "Cabin", publicKey: "cabin-key" }, "cabin-psk="],
    ["the key of a site that was re-keyed since", { name: "Cabin", publicKey: "new-key" }, "cabin-psk="],
    ["null for a peer without one", { name: "Laptop", publicKey: "laptop-key" }, null],
    ["undefined for a site not in the config", { name: "Beach", publicKey: "beach-key" }, undefined],
    ["undefined for a site that only shares a client's name", { name: "Laptop", publicKey: null }, undefined],
  ])("returns %s", (_case, site, expected) => {
    expect(findPresharedKey(config, site)).toBe(expected);
  });
});

describe("bringsPresharedKeys", () => {
  const keyed = (cabinKey: null | string, laptopKey: null | string = null) =>
    render(hub, [{ ...cabin, presharedKey: cabinKey }], [{ ...laptop, presharedKey: laptopKey }]);

  test.each([
    ["a first key", base, keyed("one="), true],
    ["a replaced key", keyed("one="), keyed("two="), true],
    ["a key in addition to a known one", keyed("one="), keyed("one=", "two="), true],
    ["a key where nothing was deployed", "", keyed("one="), true],
    ["no keys at all", "", base, false],
    ["only known keys", keyed("one=", "two="), keyed("one=", "two="), false],
    ["a removed key", keyed("one=", "two="), keyed("one="), false],
  ])("for %s", (_case, before, after, expected) => {
    expect(bringsPresharedKeys(before, after)).toBe(expected);
  });
});
