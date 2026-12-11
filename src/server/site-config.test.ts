import { describe, expect, test, vi } from "vitest";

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
function createDb(sitesInDbOrder: (typeof hub)[], settings = [WG_NETWORK]) {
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
