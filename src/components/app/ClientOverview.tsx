import type { FC } from "react";

import type { RouterOutputs } from "~/trpc/shared";
import { formatDateWithTime } from "~/utils";
import { Fact, FactStrip } from "../ui/fact-strip";
import { RelativeTime } from "../ui/timestamp";

interface Props {
  client: RouterOutputs["client"]["get"]["client"];
  connections: RouterOutputs["client"]["getConnections"];
  sites: RouterOutputs["site"]["getAll"];
}

/** Whether a client is connected, how many sites it may use, and whose it is. */
export const ClientOverview: FC<Props> = ({ client, connections, sites }) => {
  const siteName = (siteId: number) => sites.find((site) => site.id === siteId)?.name ?? "a removed site";
  const active = connections.filter((connection) => connection.state === "active");
  const latest = connections
    .filter((connection) => connection.latestHandshake)
    .toSorted((a, b) => Number(b.latestHandshake) - Number(a.latestHandshake))[0];

  return (
    <FactStrip>
      {active.length > 0 ? (
        <Fact
          detail={`Through ${active.map(({ siteId }) => siteName(siteId)).join(", ")}`}
          label="Connection"
          tone="success"
          value="Active"
        />
      ) : latest ? (
        <Fact
          detail={
            <>
              Last active <RelativeTime value={latest.latestHandshake} /> through {siteName(latest.siteId)}
            </>
          }
          label="Connection"
          tone="neutral"
          value="Inactive"
        />
      ) : (
        <Fact detail="No site has seen it yet" label="Connection" tone="neutral" value="Never connected" />
      )}
      <Fact
        detail={client.sites.map((site) => site.name).join(", ") || "Add it to a site below"}
        label="Site access"
        value={`${client.sites.length} of ${sites.length}`}
      />
      <Fact
        detail={
          <span suppressHydrationWarning={true}>
            Added {formatDateWithTime(client.createdAt)} by {client.createdBy.name}
          </span>
        }
        label="Owner"
        value={client.owner.name || client.owner.email}
      />
    </FactStrip>
  );
};
