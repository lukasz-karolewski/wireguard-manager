import { TRPCError } from "@trpc/server";

import type { Client, PrismaClient, Settings, Site } from "~/generated/prisma/client";
import { describeConfigChanges } from "~/lib/config-changes";
import type { ReleaseStatus } from "~/lib/release-status";
import { type AppliedConfig, PresharedKeys } from "~/server/preshared-keys";
import { assignSiteClientCIDR, compute_hash, generateCIDR, generateWgServerConfig } from "~/server/utils/common";

/**
 * The one place a site's key-less config is rendered. Deploy, the site list's "needs update", enrollment and
 * credential rotation all go through here, so the same site always renders to the same bytes (and hash): peers
 * are ordered by id, never by whatever order the database happens to return rows in.
 */
export type SiteConfigDb = Pick<PrismaClient, "settings" | "site" | "sitePresharedKey">;
export type SiteWithClients = Site & { clients: Client[] };
type RenderableSite = AppliedConfig & SiteWithClients;
export interface RenderedConfig {
  config: string;
  hash: string;
}

const byId = <T extends { id: number }>(rows: T[]) => rows.toSorted((a, b) => a.id - b.id);

/** A setting's value, or undefined while it is not configured. */
export function findSetting(settings: Settings[], name: string): string | undefined {
  return settings.find((setting) => setting.name === name)?.value;
}

/** The `wg_network` setting's value, or undefined while it is not configured. */
export const findWgNetwork = (settings: Settings[]) => findSetting(settings, "wg_network");

/** Looks the `wg_network` setting up on its own. */
export async function getWgNetwork(db: Pick<PrismaClient, "settings">): Promise<string | undefined> {
  return (await db.settings.findUnique({ where: { name: "wg_network" } }))?.value;
}

/** What each site runs now, which decides when a changed preshared key may reach its config. */
const withAppliedConfig = {
  agent: { select: { appliedRelease: { select: { data: true } }, revokedAt: true, version: true } },
} as const;

/**
 * - `deploy`: the config to deploy, which brings changed preshared keys;
 * - `bootstrap`: the config a site starts with when it (re-)enrolls. It has to connect to the hub as the hub is
 *   configured now, so a changed key of that link waits for the next deploy.
 */
type RenderPurpose = "bootstrap" | "deploy";

/**
 * The hub: the site whose tunnel address is the Agent endpoint, through which every agent reaches this server.
 * Undefined when the endpoint is not set, null when it is not a site's tunnel address.
 */
export function findHubId(settings: Settings[], sites: { id: number }[]): null | number | undefined {
  const agentEndpoint = findSetting(settings, "agent_endpoint");
  const wgNetwork = findWgNetwork(settings);
  if (!agentEndpoint || !wgNetwork) return undefined;
  const { hostname } = new URL(agentEndpoint);
  return sites.find((site) => generateCIDR(wgNetwork, site.id, 1, "32") === `${hostname}/32`)?.id ?? null;
}

function render(
  settings: Settings[],
  site: RenderableSite,
  otherSites: (AppliedConfig & Site)[],
  presharedKeys: PresharedKeys,
  purpose: RenderPurpose = "deploy",
): RenderedConfig {
  // A site whose key is not known yet (no agent enrolled) can't be a peer.
  const peerSites = byId(otherSites).filter((other) => other.publicKey);
  const generate = (keepHubKey: boolean) =>
    generateWgServerConfig(
      settings,
      site,
      peerSites.map((other) => ({ ...other, presharedKey: presharedKeys.toRender(site, other, keepHubKey) })),
      byId(site.clients),
    );

  let config = generate(purpose === "bootstrap");
  if (purpose === "deploy" && site.agent) {
    // Changed interface settings restart the tunnel. It then needs a new handshake right away, which fails while the
    // hub still has the old key, so the changed key waits until the interface settings are applied.
    const applied = site.agent.appliedRelease?.data;
    if (!applied || describeConfigChanges(applied, config).interfaceChanged) config = generate(true);
  }
  return { config, hash: compute_hash(config) };
}

/** Renders one site's config. Fails with PRECONDITION_FAILED while the WireGuard network is not configured. */
export async function loadSiteConfig(db: SiteConfigDb, siteId: number, purpose?: RenderPurpose) {
  const [settings, site, otherSites, links] = await Promise.all([
    db.settings.findMany(),
    db.site.findUniqueOrThrow({ include: { ...withAppliedConfig, clients: true }, where: { id: siteId } }),
    db.site.findMany({ include: withAppliedConfig, orderBy: { id: "asc" }, where: { id: { not: siteId } } }),
    db.sitePresharedKey.findMany(),
  ]);
  const wgNetwork = findWgNetwork(settings);
  if (!wgNetwork) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Set the WireGuard network in Settings first." });
  }
  const presharedKeys = new PresharedKeys(links, findHubId(settings, [site, ...otherSites]));
  return {
    ...render(settings, site, otherSites, presharedKeys, purpose),
    otherSites: byId(otherSites),
    presharedKeys,
    settings,
    site,
    wgNetwork,
  };
}

/** A site or client this site is meant to be linked to. */
export interface ExpectedPeer {
  /** Its tunnel network (a site) or tunnel address (a client). */
  address: string;
  /** Whether the release the site runs (or is about to) already contains it. */
  deployed: boolean;
  enabled: boolean;
  id: number;
  kind: "client" | "site";
  name: string;
  /** Null for a site whose agent hasn't enrolled yet: it can't be linked until its key is known. */
  publicKey: string | null;
}

/**
 * Filter for the releases that count as "on the site": what it runs, or is about to. A failed or rolled back
 * release never took effect.
 */
export const effectiveReleases = {
  status: { notIn: ["failed", "rolled_back"] satisfies ReleaseStatus[] },
};

/** The address a client has inside the tunnel when it connects through a site. */
export const clientTunnelAddress = (wgNetwork: string, siteId: number, clientId: number) =>
  assignSiteClientCIDR(wgNetwork, siteId, clientId).replace("/32", "");

/** Whether a rendered config lists the owner of this public key as a peer. */
export const configHasPeer = (config: string, publicKey: string | null) =>
  config.split("\n").includes(`PublicKey = ${publicKey}`);

/** Everyone a site should be linked to: the other sites, then its clients. Carries no private keys. */
export function expectedPeers(
  wgNetwork: string,
  site: SiteWithClients,
  otherSites: Site[],
  deployedConfig: string,
): ExpectedPeer[] {
  const isDeployed = (publicKey: string | null) => configHasPeer(deployedConfig, publicKey);
  return [
    ...otherSites.map((other) => ({
      address: generateCIDR(wgNetwork, other.id, 0, "24"),
      deployed: isDeployed(other.publicKey),
      enabled: true,
      id: other.id,
      kind: "site" as const,
      name: other.name,
      publicKey: other.publicKey,
    })),
    ...site.clients.map((client) => ({
      address: clientTunnelAddress(wgNetwork, site.id, client.id),
      deployed: isDeployed(client.publicKey),
      enabled: client.enabled,
      id: client.id,
      kind: "client" as const,
      name: client.name,
      publicKey: client.publicKey,
    })),
  ];
}

/** Renders every site's config; `rendered` is null for all of them while the WireGuard network is not configured. */
export async function loadAllSiteConfigs(db: SiteConfigDb) {
  const [settings, sites, links] = await Promise.all([
    db.settings.findMany(),
    db.site.findMany({ include: { ...withAppliedConfig, clients: true }, orderBy: { id: "asc" } }),
    db.sitePresharedKey.findMany(),
  ]);
  const wgNetwork = findWgNetwork(settings);
  const presharedKeys = new PresharedKeys(links, findHubId(settings, sites));
  return {
    sites: sites.map((site) => ({
      ...site,
      rendered: wgNetwork
        ? render(
            settings,
            site,
            sites.filter((other) => other.id !== site.id),
            presharedKeys,
          )
        : null,
    })),
    wgNetwork,
  };
}
