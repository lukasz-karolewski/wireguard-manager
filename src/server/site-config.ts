import { TRPCError } from "@trpc/server";

import type { Client, PrismaClient, Settings, Site } from "~/generated/prisma/client";
import { compute_hash, generateWgServerConfig } from "~/server/utils/common";

/**
 * The one place a site's key-less config is rendered. Deploy, the site list's "needs update", enrollment and
 * credential rotation all go through here, so the same site always renders to the same bytes (and hash): peers
 * are ordered by id, never by whatever order the database happens to return rows in.
 */
export type SiteConfigDb = Pick<PrismaClient, "settings" | "site">;
export type SiteWithClients = Site & { clients: Client[] };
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

function render(settings: Settings[], site: SiteWithClients, otherSites: Site[]): RenderedConfig {
  // A site whose key is not known yet (no agent enrolled) can't be a peer.
  const peerSites = byId(otherSites).filter((other) => other.publicKey);
  const config = generateWgServerConfig(settings, site, peerSites, byId(site.clients));
  return { config, hash: compute_hash(config) };
}

/** Renders one site's config. Fails with PRECONDITION_FAILED while the WireGuard network is not configured. */
export async function loadSiteConfig(db: SiteConfigDb, siteId: number) {
  const [settings, site, otherSites] = await Promise.all([
    db.settings.findMany(),
    db.site.findUniqueOrThrow({ include: { clients: true }, where: { id: siteId } }),
    db.site.findMany({ orderBy: { id: "asc" }, where: { id: { not: siteId } } }),
  ]);
  if (!findWgNetwork(settings)) {
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Set the WireGuard network in Settings first." });
  }
  return { ...render(settings, site, otherSites), otherSites: byId(otherSites), settings, site };
}

/** Renders every site's config; `rendered` is null for all of them while the WireGuard network is not configured. */
export async function loadAllSiteConfigs(db: SiteConfigDb) {
  const [settings, sites] = await Promise.all([
    db.settings.findMany(),
    db.site.findMany({ include: { clients: true }, orderBy: { id: "asc" } }),
  ]);
  const wgNetwork = findWgNetwork(settings);
  return {
    sites: sites.map((site) => ({
      ...site,
      rendered: wgNetwork
        ? render(
            settings,
            site,
            sites.filter((other) => other.id !== site.id),
          )
        : null,
    })),
    wgNetwork,
  };
}
