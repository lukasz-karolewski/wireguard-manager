import type { RouterOutputs } from "~/trpc/shared";

type ExpectedPeer = RouterOutputs["site"]["get"]["peers"][number];
type ReportedPeer = NonNullable<RouterOutputs["agent"]["getStatus"]>["peers"][number];

/**
 * - `active`: exchanged traffic in the last few minutes;
 * - `idle`: connected before, quiet now;
 * - `never`: on the site, but has never connected;
 * - `not_deployed`: configured here, waiting for a deploy;
 * - `no_key`: a site whose agent isn't enrolled, so it can't be linked yet;
 * - `removed`: still on the site, but no longer configured here;
 * - `unknown`: deployed, but the agent hasn't reported on it.
 */
export type PeerState = "active" | "idle" | "never" | "no_key" | "not_deployed" | "removed" | "unknown";

export interface SitePeer {
  address: string | null;
  enabled: boolean;
  endpoint: string | null;
  href: string | null;
  key: string;
  kind: "client" | "other" | "site";
  latestHandshake: Date | null;
  name: string;
  rxBytes: number;
  state: PeerState;
  txBytes: number;
}

export function stateOf(
  expected: Pick<ExpectedPeer, "deployed" | "publicKey">,
  reported: Pick<ReportedPeer, "active" | "latestHandshake"> | undefined,
): PeerState {
  if (reported) return reported.active ? "active" : reported.latestHandshake ? "idle" : "never";
  if (!expected.publicKey) return "no_key";
  return expected.deployed ? "unknown" : "not_deployed";
}

const byName = (a: SitePeer, b: SitePeer) => a.name.localeCompare(b.name);

/** Joins who a site should be linked to with what its agent reports, so gaps on either side show up. */
export function mergePeers(expected: ExpectedPeer[], reported: ReportedPeer[]): SitePeer[] {
  const reportedByKey = new Map(reported.map((peer) => [peer.publicKey, peer]));
  const expectedKeys = new Set(expected.map((peer) => peer.publicKey));

  const configured = expected.map((peer): SitePeer => {
    const report = peer.publicKey ? reportedByKey.get(peer.publicKey) : undefined;
    return {
      address: peer.address,
      enabled: peer.enabled,
      endpoint: report?.endpoint ?? null,
      href: `/${peer.kind}s/${peer.id}`,
      key: `${peer.kind}-${peer.id}`,
      kind: peer.kind,
      latestHandshake: report?.latestHandshake ?? null,
      name: peer.name,
      rxBytes: report?.rxBytes ?? 0,
      state: stateOf(peer, report),
      txBytes: report?.txBytes ?? 0,
    };
  });
  const leftovers = reported
    .filter((peer) => !expectedKeys.has(peer.publicKey))
    .map(
      (peer): SitePeer => ({
        address: null,
        enabled: true,
        endpoint: peer.endpoint,
        href: null,
        key: peer.publicKey,
        kind: "other",
        latestHandshake: peer.latestHandshake,
        name: peer.name ?? peer.publicKey,
        rxBytes: peer.rxBytes,
        state: "removed",
        txBytes: peer.txBytes,
      }),
    );

  return [...configured, ...leftovers].toSorted(byName);
}
