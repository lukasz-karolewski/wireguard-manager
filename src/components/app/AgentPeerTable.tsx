import type { FC } from "react";

import type { RouterOutputs } from "~/trpc/shared";
import { cardClassName } from "../ui/card";
import { Timestamp } from "../ui/timestamp";

type Peer = NonNullable<RouterOutputs["agent"]["getStatus"]>["peers"][number];

const UNITS = ["B", "KiB", "MiB", "GiB", "TiB"];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), UNITS.length - 1);
  return `${(bytes / 1024 ** exponent).toFixed(1)} ${UNITS[exponent]}`;
}

/** Per-peer handshake and transfer stats from the agent's last status report. */
export const AgentPeerTable: FC<{ peers: Peer[] }> = ({ peers }) => {
  if (peers.length === 0) {
    return <p className="text-label text-ink-muted">No peers reported by the agent.</p>;
  }

  return (
    <div className={`${cardClassName} overflow-x-auto`}>
      <table className="w-full text-left text-label">
        <thead className="border-b border-border bg-surface-2 text-caption text-ink-muted">
          <tr>
            <th className="px-3 py-2 font-medium">Peer</th>
            <th className="px-3 py-2 font-medium">Endpoint</th>
            <th className="px-3 py-2 font-medium">Last handshake</th>
            <th className="px-3 py-2 text-right font-medium">Received</th>
            <th className="px-3 py-2 text-right font-medium">Sent</th>
          </tr>
        </thead>
        <tbody>
          {peers.map((peer) => (
            <tr className="border-b border-border last:border-b-0" key={peer.publicKey}>
              <td className="max-w-48 truncate px-3 py-2">
                {peer.name ?? <span className="font-mono text-caption text-ink-muted">{peer.publicKey}</span>}
              </td>
              <td className="px-3 py-2 font-mono text-caption">{peer.endpoint ?? "—"}</td>
              <td className="px-3 py-2">
                <Timestamp fallback="Never" value={peer.latestHandshake} />
              </td>
              <td className="px-3 py-2 text-right font-mono text-caption">{formatBytes(peer.rxBytes)}</td>
              <td className="px-3 py-2 text-right font-mono text-caption">{formatBytes(peer.txBytes)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
