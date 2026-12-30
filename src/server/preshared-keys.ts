import { TRPCError } from "@trpc/server";

import type { Site, SitePresharedKey } from "~/generated/prisma/client";
import { canChangePresharedKeys } from "~/lib/agent-version";
import { findPresharedKey } from "~/lib/config-changes";

/** The part of a site that tells what it runs now. No agent: it is managed by hand, and what it runs is unknown. */
export interface AppliedConfig {
  agent: null | { appliedRelease: null | { data: string }; version: null | string };
}

type LinkedSite = AppliedConfig & Pick<Site, "id" | "name" | "publicKey">;

/** How far a link's preshared key has come: `rolling_out` while a site still runs an older key (or none, or too many). */
export type PresharedKeyState = "off" | "on" | "rolling_out";

/** The key of a link's row, which holds each pair of sites once. */
export function presharedKeyPair(siteId: number, peerId: number) {
  return { siteAId: Math.min(siteId, peerId), siteBId: Math.max(siteId, peerId) };
}

/** The key the site runs for the link to its peer: null when none, undefined when that isn't known. */
const appliedKey = (site: LinkedSite, peer: LinkedSite) =>
  findPresharedKey(site.agent?.appliedRelease?.data ?? "", peer);

/**
 * The preshared keys of the links between sites (docs/adr/0003-preshared-keys.md).
 *
 * WireGuard can't accept an old and a new key at once, and agents get their releases through the hub's tunnel. If the
 * hub changed a key first, the other site could no longer fetch the release with that key. The other site can go
 * first: its open session outlasts the change by a minute or more, which is enough to confirm the release, and the hub's
 * own agent can always be reached. So the hub's config only ever contains the key the other site already runs.
 */
export class PresharedKeys {
  private readonly keys: Map<string, string>;

  constructor(
    links: Pick<SitePresharedKey, "presharedKey" | "siteAId" | "siteBId">[],
    /**
     * Undefined while there is no Agent endpoint, so no agents to cut off. Null when it is set but can't be matched to a
     * site: then no order is safe, and every site keeps the keys it runs.
     */
    private readonly hubId: null | number | undefined,
  ) {
    this.keys = new Map(links.map((link) => [`${link.siteAId}-${link.siteBId}`, link.presharedKey]));
  }

  /** The key the link is meant to have. */
  private wanted(site: LinkedSite, peer: LinkedSite): null | string {
    const { siteAId, siteBId } = presharedKeyPair(site.id, peer.id);
    return this.keys.get(`${siteAId}-${siteBId}`) ?? null;
  }

  /** The key to put in `site`'s config for `peer`. `keepHubKey` leaves the link to the hub as it is now. */
  toRender(site: LinkedSite, peer: LinkedSite, keepHubKey: boolean): null | string {
    if (this.hubId === null) return this.running(site, peer);
    if (site.id === this.hubId) return this.ofHubLink(peer, site);
    if (peer.id === this.hubId && keepHubKey) return this.ofHubLink(site, peer);
    return this.wanted(site, peer);
  }

  /** The key a link to the hub has now, which the other site decides. */
  private ofHubLink(site: LinkedSite, hub: LinkedSite): null | string {
    // Without an agent there is no release to wait for: the admin installs the config by hand.
    return site.agent ? this.running(site, hub) : this.wanted(site, hub);
  }

  /** The key `site` runs for `peer`, or else what `peer` expects of it. */
  private running(site: LinkedSite, peer: LinkedSite): null | string {
    const own = appliedKey(site, peer);
    if (own !== undefined) return own;
    const expected = appliedKey(peer, site);
    // Keys only change once both agents have applied a release, so if neither has, this one was installed by hand.
    return expected === undefined ? this.wanted(site, peer) : expected;
  }

  /** Whether a link is meant to have a key, how far that has come, and the sites still to be deployed for it, in the order they have to be. */
  rollout(
    site: LinkedSite,
    peer: LinkedSite,
  ): { blocked: boolean; hasKey: boolean; state: PresharedKeyState; waitingFor: string[] } {
    const wanted = this.wanted(site, peer);
    const waitingFor = [
      [site, peer],
      [peer, site],
    ]
      .filter(([end, other]) => end.agent && (appliedKey(end, other) ?? null) !== wanted)
      .map(([end]) => end)
      .toSorted((a, b) => Number(a.id === this.hubId) - Number(b.id === this.hubId) || a.id - b.id)
      .map((end) => end.name);
    return {
      // Deploying won't help until the hub can be identified.
      blocked: this.hubId === null && waitingFor.length > 0,
      hasKey: wanted !== null,
      state: waitingFor.length > 0 ? "rolling_out" : wanted ? "on" : "off",
      waitingFor,
    };
  }
}

/**
 * Refuses to send or change preshared keys while a site involved runs an agent that isn't up to it: older ones fetch
 * keys protected by nothing but the tunnel, and the oldest can't remove a key or roll one back.
 */
export function requirePresharedKeyAgents(sites: { agent: null | { version: null | string }; name: string }[]) {
  const names = (match: (version: null | string) => boolean) =>
    sites.flatMap((site) => (site.agent && match(site.agent.version) ? site.name : [])).join(" and ");

  const silent = names((version) => version === null);
  if (silent) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: `Wait until the agent on ${silent} has connected. This involves preshared keys, which need a recent agent.`,
    });
  }
  const outdated = names((version) => !canChangePresharedKeys(version));
  if (outdated) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: `Update the agent on ${outdated} first. Older agents can't receive preshared keys safely.`,
    });
  }
}
