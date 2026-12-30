import { describe, expect, test, vi } from "vitest";

import type { Settings, Site } from "~/generated/prisma/client";
import { findPresharedKey } from "~/lib/config-changes";
import { generateWgServerConfig } from "~/server/utils/common";
import { loadAllSiteConfigs, loadSiteConfig, type SiteConfigDb } from "./site-config";

const WG_NETWORK = { name: "wg_network", value: "10.13.0.0/16" };

const site = (id: number, name: string) => ({
  DNS: null,
  endpointAddress: `${name}.example.com:51820`,
  id,
  interfaceName: "wg0",
  listenPort: 51_820,
  localAddresses: `192.168.${id}.0/24`,
  name,
  piholeDNS: null,
  postDown: null,
  postUp: null,
  privateKey: null,
  publicKey: `${name}PublicKey`.padEnd(43, "A").concat("="),
});
const client = (id: number, name: string) => ({ id, name, publicKey: `${name}Key`.padEnd(43, "A").concat("=") });

const hub = { ...site(1, "hub"), clients: [client(5, "phone"), client(4, "laptop")] };
const cabin = { ...site(2, "cabin"), clients: [] };
const beach = { ...site(3, "beach"), clients: [] };

/** A db whose queries return rows in the given (arbitrary) order, as SQLite does without an ORDER BY. */
function createDb(sitesInDbOrder: (typeof hub)[], settings = [WG_NETWORK], links: object[] = []) {
  return {
    settings: { findMany: vi.fn().mockResolvedValue(settings) },
    site: {
      findMany: vi.fn(({ where }: { where?: { id?: { not: number } } } = {}) =>
        Promise.resolve(sitesInDbOrder.filter((s) => s.id !== where?.id?.not)),
      ),
      findUniqueOrThrow: vi.fn(({ where }: { where: { id: number } }) =>
        Promise.resolve(sitesInDbOrder.find((s) => s.id === where.id)),
      ),
    },
    sitePresharedKey: { findMany: vi.fn().mockResolvedValue(links) },
  } as unknown as SiteConfigDb;
}

describe("site config rendering", () => {
  test("a site renders to the same config and hash whatever order the db returns sites and clients", async () => {
    const forDeploy = await loadSiteConfig(createDb([beach, hub, cabin]), 1);
    const forSiteList = await loadAllSiteConfigs(
      createDb([cabin, beach, { ...hub, clients: [...hub.clients].reverse() }]),
    );

    const listed = forSiteList.sites.find((s) => s.id === 1)!.rendered!;
    expect(listed.hash).toBe(forDeploy.hash);
    expect(listed.config).toBe(forDeploy.config);
  });

  test("lists site peers and client peers by id", async () => {
    const { config } = await loadSiteConfig(createDb([beach, hub, cabin]), 1);

    const peerNames = [...config.matchAll(/^# (?:site: )?(\S+)$/gm)].map((match) => match[1]);
    expect(peerNames).toEqual(["cabin", "beach", "laptop", "phone"]);
  });

  test("leaves out peer sites whose public key is not known yet", async () => {
    const { config } = await loadSiteConfig(
      createDb([hub, { ...cabin, publicKey: null as unknown as string }, beach]),
      1,
    );

    expect(config).not.toContain("cabin");
    expect(config).not.toMatch(/PublicKey = (null)?$/m);
    expect(config).toContain("# site: beach");
  });

  test("returns the other sites by id alongside the rendered site", async () => {
    const result = await loadSiteConfig(createDb([beach, hub, cabin]), 1);

    expect(result.site.id).toBe(1);
    expect(result.otherSites.map((s) => s.id)).toEqual([2, 3]);
  });

  test("cannot render a single site before the WireGuard network is configured", async () => {
    await expect(loadSiteConfig(createDb([hub], []), 1)).rejects.toMatchObject({ code: "PRECONDITION_FAILED" });
  });

  test("lists every site without a rendered config before the WireGuard network is configured", async () => {
    const result = await loadAllSiteConfigs(createDb([hub, cabin], []));

    expect(result.wgNetwork).toBeUndefined();
    expect(result.sites.map((s) => [s.id, s.rendered])).toEqual([
      [1, null],
      [2, null],
    ]);
  });
});

describe("preshared keys of links between sites", () => {
  const settings = [WG_NETWORK, { name: "agent_endpoint", value: "http://10.13.1.1:8888" }];
  const OLD = "b2xkS2V5QUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUE=";
  const NEW = "bmV3S2V5QUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUE=";
  const HUB = 1;
  const CABIN = 2;
  const BEACH = 3;
  const sites = [hub, cabin, beach];

  /** An agent whose applied release has the given key for each listed peer (by site id). */
  function running(siteId: number, keys: Record<number, null | string> = {}, changes: Partial<Site> = {}) {
    const self = sites.find((s) => s.id === siteId)!;
    const peers = sites
      .filter((s) => s.id !== siteId)
      .map((s) => ({ ...s, presharedKey: keys[s.id] ?? null })) as unknown as Site[];
    const data = generateWgServerConfig(
      settings as Settings[],
      { ...self, ...changes } as unknown as Site,
      peers,
      self.clients as never,
    );
    return { appliedRelease: { data }, version: "agent-v0.1.4" };
  }
  const enrolledOnly = { appliedRelease: null, version: "agent-v0.1.4" };

  type Agent = null | ReturnType<typeof running> | typeof enrolledOnly;
  function db(agents: [Agent, Agent, Agent], links: [number, number, null | string][], withSettings = settings) {
    return createDb(
      sites.map((s, i) => ({ ...s, agent: agents[i] })),
      withSettings,
      links.flatMap(([siteAId, siteBId, presharedKey]) => (presharedKey ? [{ presharedKey, siteAId, siteBId }] : [])),
    );
  }

  /** The key in `siteId`'s config for `peerId`, checking that the site list renders the same as a deploy. */
  async function renderedKey(world: SiteConfigDb, siteId: number, peerId: number) {
    const { config } = await loadSiteConfig(world, siteId);
    const all = await loadAllSiteConfigs(world);
    expect(all.sites.find((s) => s.id === siteId)!.rendered!.config).toBe(config);
    return findPresharedKey(config, sites.find((s) => s.id === peerId)!);
  }

  test.each([
    ["added", null, NEW],
    ["replaced", OLD, NEW],
    ["removed", OLD, null],
  ])("a %s key reaches the hub only after the other site applied it", async (_change, before, after) => {
    const links: [number, number, null | string][] = [[HUB, CABIN, after]];
    const hubAgent = running(HUB, { [CABIN]: before });
    const waiting = db([hubAgent, running(CABIN, { [HUB]: before }), null], links);

    expect(await renderedKey(waiting, CABIN, HUB)).toBe(after);
    expect(await renderedKey(waiting, HUB, CABIN)).toBe(before);

    const applied = db([hubAgent, running(CABIN, { [HUB]: after }), null], links);
    expect(await renderedKey(applied, HUB, CABIN)).toBe(after);
  });

  test("a key between two sites other than the hub is in both configs at once", async () => {
    const world = db([running(HUB), running(CABIN), running(BEACH)], [[CABIN, BEACH, NEW]]);

    expect(await renderedKey(world, CABIN, BEACH)).toBe(NEW);
    expect(await renderedKey(world, BEACH, CABIN)).toBe(NEW);
  });

  test.each([
    ["changes its interface settings", running(CABIN, { [HUB]: OLD }, { listenPort: 51_821 }), OLD],
    ["has no applied release yet", enrolledOnly, OLD],
  ])("a site that %s keeps the hub's current key, but not other keys", async (_case, cabinAgent, expected) => {
    const world = db(
      [running(HUB, { [CABIN]: OLD }), cabinAgent, null],
      [
        [HUB, CABIN, NEW],
        [CABIN, BEACH, NEW],
      ],
    );

    expect(await renderedKey(world, CABIN, HUB)).toBe(expected);
    expect(await renderedKey(world, CABIN, BEACH)).toBe(NEW);
  });

  test.each([
    ["re-enrolling", running(CABIN, { [HUB]: OLD })],
    ["enrolling for the first time", enrolledOnly],
  ])("the config for a site %s connects to the hub with the hub's current key", async (_case, cabinAgent) => {
    const world = db([running(HUB, { [CABIN]: OLD }), cabinAgent, null], [[HUB, CABIN, NEW]]);

    const { config } = await loadSiteConfig(world, CABIN, "bootstrap");

    expect(findPresharedKey(config, hub)).toBe(OLD);
  });

  test("a site enrolling with a hub that has no agent gets the key the hub was set up with by hand", async () => {
    const { config } = await loadSiteConfig(db([null, enrolledOnly, null], [[HUB, CABIN, NEW]]), CABIN, "bootstrap");

    expect(findPresharedKey(config, hub)).toBe(NEW);
  });

  test("a hand-installed key survives enrolling both sites before either is deployed", async () => {
    const world = db([enrolledOnly, enrolledOnly, null], [[HUB, CABIN, OLD]]);

    expect(await renderedKey(world, HUB, CABIN)).toBe(OLD);
    expect(await renderedKey(world, CABIN, HUB)).toBe(OLD);
  });

  test("the hub follows the other site's key even when the hub was re-keyed since", async () => {
    const world = db([running(HUB, { [CABIN]: OLD }), running(CABIN, { [HUB]: NEW }), null], [[HUB, CABIN, NEW]]);
    const rekeyed = {
      ...hub,
      agent: running(HUB, { [CABIN]: OLD }),
      publicKey: "rekeyedHub".padEnd(43, "A").concat("="),
    };
    vi.mocked(world.site.findUniqueOrThrow).mockResolvedValue(rekeyed as never);

    expect(findPresharedKey((await loadSiteConfig(world, HUB)).config, cabin)).toBe(NEW);
  });

  test("while the hub can't be identified, every site keeps the key it runs", async () => {
    const world = db(
      [running(HUB, { [CABIN]: OLD }), running(CABIN, { [HUB]: OLD }), null],
      [[HUB, CABIN, NEW]],
      [WG_NETWORK, { name: "agent_endpoint", value: "http://wg.example.com:8888" }],
    );

    expect(await renderedKey(world, HUB, CABIN)).toBe(OLD);
    expect(await renderedKey(world, CABIN, HUB)).toBe(OLD);
    const { otherSites, presharedKeys, site } = await loadSiteConfig(world, HUB);
    expect(presharedKeys.rollout(site, otherSites[0]!)).toMatchObject({ blocked: true, state: "rolling_out" });
  });

  test("a site without an agent doesn't hold the hub back", async () => {
    const world = db([running(HUB), null, null], [[HUB, CABIN, NEW]]);

    expect(await renderedKey(world, HUB, CABIN)).toBe(NEW);
  });

  test.each([
    ["neither site", null, null, "rolling_out", ["cabin", "hub"]],
    ["the other site", NEW, null, "rolling_out", ["hub"]],
    ["both sites", NEW, NEW, "on", []],
  ])("rollout of a new hub link key applied by %s", async (_who, cabinRuns, hubRuns, state, waitingFor) => {
    const world = db(
      [running(HUB, { [CABIN]: hubRuns }), running(CABIN, { [HUB]: cabinRuns }), null],
      [[HUB, CABIN, NEW]],
    );

    const { otherSites, presharedKeys, site } = await loadSiteConfig(world, HUB);

    expect(presharedKeys.rollout(site, otherSites[0]!)).toEqual({ blocked: false, hasKey: true, state, waitingFor });
  });

  test.each([
    ["still applied", OLD, "rolling_out", ["cabin", "hub"]],
    ["gone", null, "off", []],
  ])("rollout of a removed key that is %s", async (_case, applied, state, waitingFor) => {
    const world = db([running(HUB, { [CABIN]: applied }), running(CABIN, { [HUB]: applied }), null], []);

    const { otherSites, presharedKeys, site } = await loadSiteConfig(world, HUB);

    expect(presharedKeys.rollout(site, otherSites[0]!)).toEqual({ blocked: false, hasKey: false, state, waitingFor });
  });
});
