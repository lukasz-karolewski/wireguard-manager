import NextLink from "next/link";
import type { FC } from "react";

import type { RouterOutputs } from "~/trpc/shared";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { cardClassName } from "../ui/card";
import { formatTraffic, PeerConnection } from "./PeerConnection";

type Site = RouterOutputs["site"]["getAll"][number];
type Connection = RouterOutputs["client"]["getConnections"][number];

interface Props {
  /** A site is being added or removed. */
  busy: boolean;
  connections: Connection[];
  /** Ids of the sites the client is linked to. */
  linkedSiteIds: Set<number>;
  onAdd: (site: Site) => void;
  onRemove: (site: Site) => void;
  sites: Site[];
}

/** Every site, with how the client is connected to it, and whether it may connect at all. */
export const ClientSiteTable: FC<Props> = ({ busy, connections, linkedSiteIds, onAdd, onRemove, sites }) => {
  if (sites.length === 0) return <p className="text-ink-muted text-label">There are no sites yet.</p>;
  const connectionBySite = new Map(connections.map((connection) => [connection.siteId, connection]));

  return (
    <div className={`${cardClassName} relative overflow-x-auto`}>
      <table className="w-full text-left text-label">
        <thead className="border-border border-b text-caption text-ink-muted">
          <tr className="[&>th]:whitespace-nowrap [&>th]:px-4 [&>th]:py-2 [&>th]:font-medium">
            <th scope="col">Site</th>
            <th scope="col">Connection</th>
            <th scope="col">Tunnel address</th>
            <th scope="col">Connects from</th>
            <th scope="col">Received / sent</th>
            <th scope="col">
              <span className="sr-only">Access</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {sites.map((site) => {
            const linked = linkedSiteIds.has(site.id);
            const connection = connectionBySite.get(site.id);
            return (
              <tr className="[&>td]:whitespace-nowrap [&>td]:px-4 [&>td]:py-2" key={site.id}>
                <td>
                  <span className="flex items-center gap-2">
                    <NextLink
                      className="font-medium text-ink underline-offset-4 hover:underline"
                      href={`/sites/${site.id}`}
                    >
                      {site.name}
                    </NextLink>
                    {site.isDefault ? <Badge variant="accent">Default</Badge> : null}
                  </span>
                </td>
                <td>
                  {linked && !site.publicKey ? (
                    <PeerConnection latestHandshake={null} state="no_key" />
                  ) : connection ? (
                    <PeerConnection latestHandshake={connection.latestHandshake} state={connection.state} />
                  ) : (
                    <span className="text-ink-muted">No access</span>
                  )}
                </td>
                <td className="font-mono text-caption">{connection?.address ?? "—"}</td>
                <td className="font-mono text-caption">{connection?.endpoint ?? "—"}</td>
                <td className="font-mono text-caption">{connection ? formatTraffic(connection) : "—"}</td>
                <td className="text-right">
                  <Button
                    aria-label={linked ? `Remove from ${site.name}` : `Add to ${site.name}`}
                    disabled={busy}
                    onClick={() => (linked ? onRemove(site) : onAdd(site))}
                    size="sm"
                    variant={linked ? "ghost" : "secondary"}
                  >
                    {linked ? "Remove" : "Add"}
                  </Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};
