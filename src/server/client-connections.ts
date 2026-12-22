import "server-only";
import type { PrismaClient } from "~/generated/prisma/client";
import { type PeerState, stateOf } from "~/lib/site-peers";
import { reportedPeers } from "~/server/agent/peers";
import { clientTunnelAddress, configHasPeer, effectiveReleases, getWgNetwork } from "~/server/site-config";

export interface ClientConnection {
  /** The client's address inside the tunnel on this site; null while the network is not configured. */
  address: string | null;
  endpoint: string | null;
  latestHandshake: Date | null;
  rxBytes: number;
  siteId: number;
  /** `removed`: no longer linked here, but the site still accepts the client until its next deploy. */
  state: PeerState;
  txBytes: number;
}

type Db = Pick<PrismaClient, "agent" | "client" | "release" | "settings">;

/**
 * How a client stands with each site it is linked to, and each site that still accepts it after being unlinked:
 * whether the site's config includes it yet, and what the site's agent reports about it.
 */
export async function loadClientConnections(db: Db, clientId: number): Promise<ClientConnection[]> {
  const [client, wgNetwork, agents, releases] = await Promise.all([
    db.client.findUniqueOrThrow({
      select: { publicKey: true, sites: { select: { id: true } } },
      where: { id: clientId },
    }),
    getWgNetwork(db),
    db.agent.findMany({ select: { connected: true, peerStatus: true, revokedAt: true, siteId: true } }),
    // Newest first, so `distinct` keeps the newest release of each site.
    db.release.findMany({
      distinct: ["SiteId"],
      orderBy: { id: "desc" },
      select: { data: true, SiteId: true },
      where: effectiveReleases,
    }),
  ]);

  const { publicKey } = client;
  const linked = new Set(client.sites.map((site) => site.id));
  const deployed = new Set(
    releases.filter((release) => configHasPeer(release.data, publicKey)).map((release) => release.SiteId),
  );
  const agentBySite = new Map(agents.map((agent) => [agent.siteId, agent]));

  return [...new Set([...linked, ...deployed])].map((siteId) => {
    const agent = agentBySite.get(siteId);
    const report = agent && reportedPeers(agent).find((peer) => peer.publicKey === publicKey);
    return {
      address: wgNetwork ? clientTunnelAddress(wgNetwork, siteId, clientId) : null,
      endpoint: report?.endpoint ?? null,
      latestHandshake: report?.latestHandshake ?? null,
      rxBytes: report?.rxBytes ?? 0,
      siteId,
      state: linked.has(siteId) ? stateOf({ deployed: deployed.has(siteId), publicKey }, report) : "removed",
      txBytes: report?.txBytes ?? 0,
    };
  });
}
