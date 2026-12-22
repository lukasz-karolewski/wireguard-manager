import NextLink from "next/link";
import { type FC, type ReactNode, useId } from "react";

import type { SitePeer } from "~/lib/site-peers";
import { Badge } from "../ui/badge";
import { cardClassName } from "../ui/card";
import { formatTraffic, PeerConnection } from "./PeerConnection";

const GROUPS = [
  { kind: "site", label: "Sites" },
  { kind: "client", label: "Clients" },
  { kind: "other", label: "No longer configured" },
] as const;

interface Props {
  /** The site's agent reports connection data; without it only names and addresses are shown. */
  monitored: boolean;
  peers: SitePeer[];
}

/** Everyone a site is linked to, sites first, with whether each is connected. */
export const SitePeerTable: FC<Props> = ({ monitored, peers }) => {
  if (peers.length === 0) {
    return <p className="text-ink-muted text-label">No other sites or clients are linked to this site yet.</p>;
  }

  return (
    <div className={`${cardClassName} overflow-x-auto`}>
      <table className="w-full text-left text-label">
        <thead className="border-border border-b text-caption text-ink-muted">
          <tr>
            <HeadCell>Name</HeadCell>
            {monitored ? <HeadCell>Connection</HeadCell> : null}
            <HeadCell>Tunnel address</HeadCell>
            {monitored ? (
              <>
                <HeadCell>Connects from</HeadCell>
                <HeadCell className="text-right">Received / sent</HeadCell>
              </>
            ) : null}
          </tr>
        </thead>
        {GROUPS.map(({ kind, label }) => (
          <PeerGroup
            key={kind}
            label={label}
            monitored={monitored}
            peers={peers.filter((peer) => peer.kind === kind)}
          />
        ))}
      </table>
    </div>
  );
};

const HeadCell: FC<{ children: ReactNode; className?: string }> = ({ children, className = "" }) => (
  <th className={`whitespace-nowrap px-4 py-2 font-medium ${className}`} scope="col">
    {children}
  </th>
);

const PeerGroup: FC<Props & { label: string }> = ({ label, monitored, peers }) => {
  const labelId = useId();
  if (peers.length === 0) return null;

  return (
    <tbody aria-labelledby={labelId} className="border-border border-b last:border-b-0">
      <tr className="bg-surface-2">
        <th
          className="px-4 py-1.5 font-medium text-caption text-ink-muted"
          colSpan={monitored ? 5 : 2}
          id={labelId}
          scope="rowgroup"
        >
          {label} ({peers.length})
        </th>
      </tr>
      {peers.map((peer) => (
        <tr className="border-border border-t" key={peer.key}>
          <td className="max-w-56 px-4 py-2.5">
            <span className="flex min-w-0 items-center gap-2">
              {peer.href ? (
                <NextLink className="truncate font-medium text-ink underline-offset-4 hover:underline" href={peer.href}>
                  {peer.name}
                </NextLink>
              ) : (
                <span className="truncate" title={peer.name}>
                  {peer.name}
                </span>
              )}
              {peer.enabled ? null : <Badge>Disabled</Badge>}
            </span>
          </td>
          {monitored ? (
            <td className="whitespace-nowrap px-4 py-2.5">
              <PeerConnection latestHandshake={peer.latestHandshake} state={peer.state} />
            </td>
          ) : null}
          <td className="whitespace-nowrap px-4 py-2.5 font-mono text-caption">{peer.address ?? "—"}</td>
          {monitored ? (
            <>
              <td className="whitespace-nowrap px-4 py-2.5 font-mono text-caption">{peer.endpoint ?? "—"}</td>
              <td className="whitespace-nowrap px-4 py-2.5 text-right font-mono text-caption">{formatTraffic(peer)}</td>
            </>
          ) : null}
        </tr>
      ))}
    </tbody>
  );
};
