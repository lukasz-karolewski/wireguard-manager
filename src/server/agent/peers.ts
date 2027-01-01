import { peerStatusSchema } from "~/server/agent/protocol";

/**
 * A peer in use renews its handshake at least every 3 minutes; the extra minute covers the agent reporting only
 * once a minute.
 */
const PEER_ACTIVE_MS = 4 * 60 * 1000;

export const isAgentOnline = (agent: { connected: boolean; revokedAt: Date | null }) =>
  agent.connected && agent.revokedAt === null;

/** The peers a site's agent last reported, with whether each is in use now. Empty if it never reported. */
export function reportedPeers(agent: { connected: boolean; peerStatus: unknown; revokedAt: Date | null }) {
  const reported = peerStatusSchema.array().safeParse(agent.peerStatus);
  if (!reported.success) return [];

  const online = isAgentOnline(agent);
  const activeSince = Date.now() - PEER_ACTIVE_MS;
  return reported.data.map((peer) => ({
    // Only an online agent's report is recent enough to tell.
    active: online && peer.latestHandshake * 1000 >= activeSince,
    endpoint: peer.endpoint,
    // Unix seconds; 0 means the peer never completed a handshake.
    latestHandshake: peer.latestHandshake ? new Date(peer.latestHandshake * 1000) : null,
    publicKey: peer.publicKey,
    rxBytes: peer.rxBytes,
    txBytes: peer.txBytes,
  }));
}
