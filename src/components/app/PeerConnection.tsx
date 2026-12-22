import type { FC } from "react";

import type { PeerState } from "~/lib/site-peers";
import { StatusDot } from "../ui/status-dot";
import { RelativeTime } from "../ui/timestamp";

const UNITS = ["B", "KiB", "MiB", "GiB", "TiB"];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), UNITS.length - 1);
  return `${(bytes / 1024 ** exponent).toFixed(1)} ${UNITS[exponent]}`;
}

/** "received / sent" as the site counts it, or a dash for a peer that never connected. */
export function formatTraffic(peer: { latestHandshake: Date | null; rxBytes: number; txBytes: number }): string {
  return peer.latestHandshake ? `${formatBytes(peer.rxBytes)} / ${formatBytes(peer.txBytes)}` : "—";
}

const STATE_LABELS: Record<Exclude<PeerState, "idle">, string> = {
  active: "Active",
  never: "Never connected",
  no_key: "Agent not set up",
  not_deployed: "Not deployed yet",
  removed: "Still on the site",
  unknown: "No data yet",
};

interface Props {
  latestHandshake: Date | null;
  state: PeerState;
}

/** Whether a peer is connected to a site, or why it isn't. */
export const PeerConnection: FC<Props> = ({ latestHandshake, state }) => (
  <span className="inline-flex items-center gap-2">
    <StatusDot color={state === "active" ? "success" : "neutral"} />
    {state === "idle" ? (
      <span className="text-ink-muted">
        Last active <RelativeTime value={latestHandshake} />
      </span>
    ) : (
      <span className={state === "active" ? "text-ink" : "text-ink-muted"}>{STATE_LABELS[state]}</span>
    )}
  </span>
);
