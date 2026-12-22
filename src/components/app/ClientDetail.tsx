"use client";

import NiceModal from "@ebay/nice-modal-react";
import NextLink from "next/link";
import { useRouter } from "next/navigation";
import { type FC, Fragment, type ReactNode, useState } from "react";
import { toast } from "react-hot-toast";

import { api } from "~/trpc/react";
import type { RouterOutputs } from "~/trpc/shared";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Disclosure } from "../ui/disclosure";
import { Notice } from "../ui/notice";
import PageHeader from "../ui/page-header";
import { AddEditClientModal, mapClientForEdit } from "./AddEditClientModal";
import { ClientConfigPicker } from "./ClientConfigPicker";
import { ClientOverview } from "./ClientOverview";
import { ClientSiteTable } from "./ClientSiteTable";

type Site = RouterOutputs["site"]["getAll"][number];

interface ClientDetailProps {
  clientData: RouterOutputs["client"]["get"];
  connections: RouterOutputs["client"]["getConnections"];
  sites: Site[];
}

/** How often the connections are re-read. Agents report once a minute, so more often shows little more. */
const CONNECTIONS_POLL_MS = 15_000;

export const ClientDetail: FC<ClientDetailProps> = ({ clientData, connections, sites }) => {
  const { client, configs } = clientData;
  const router = useRouter();
  const { data: liveConnections, refetch } = api.client.getConnections.useQuery(
    { id: client.id },
    { initialData: connections, refetchInterval: CONNECTIONS_POLL_MS },
  );
  // Decided once: the section must not close by itself while a new device is being set up.
  const [neverConnected] = useState(() => connections.every((connection) => !connection.latestHandshake));

  const options = {
    onError: (error: { message: string }) => {
      toast.error(error.message);
    },
    onSuccess: () => {
      void refetch();
      router.refresh();
    },
  };
  const disable = api.client.disable.useMutation(options);
  const enable = api.client.enable.useMutation(options);
  const addToSite = api.client.addToSite.useMutation(options);
  const removeFromSite = api.client.removeFromSite.useMutation(options);

  const linkedSiteIds = new Set(client.sites.map((site) => site.id));
  const sitesInState = (state: "not_deployed" | "removed") => {
    const ids = new Set(liveConnections.filter((connection) => connection.state === state).map(({ siteId }) => siteId));
    return sites.filter((site) => ids.has(site.id));
  };
  // Nobody waits for a disabled client to get access.
  const awaitingAccess = client.enabled ? sitesInState("not_deployed").filter((site) => site.publicKey) : [];
  const awaitingRemoval = sitesInState("removed");
  const acceptedBy = sites.filter(
    (site) =>
      linkedSiteIds.has(site.id) &&
      liveConnections.some(({ siteId, state }) => siteId === site.id && state !== "not_deployed"),
  );

  return (
    <>
      <PageHeader
        badge={client.enabled ? null : <Badge>Disabled</Badge>}
        parents={[{ href: "/", label: "Clients" }]}
        title={client.name}
      >
        {client.enabled ? (
          <Button disabled={disable.isPending} onClick={() => disable.mutate({ id: client.id })} variant="ghost">
            Disable
          </Button>
        ) : (
          <Button disabled={enable.isPending} onClick={() => enable.mutate({ id: client.id })}>
            Enable
          </Button>
        )}
        <Button
          onClick={async () => {
            await NiceModal.show(AddEditClientModal, { client: mapClientForEdit(client) });
            options.onSuccess();
          }}
          variant="secondary"
        >
          Edit client
        </Button>
      </PageHeader>

      <div className="flex flex-col gap-8">
        <div className="flex flex-col gap-4">
          <ClientOverview client={client} connections={liveConnections} sites={sites} />
          {!client.enabled && acceptedBy.length > 0 ? (
            <Notice title="Disabled, but sites still accept it" tone="warning">
              <p>
                Disabling hides this client&apos;s configs. A device that already has one can still connect through{" "}
                <SiteLinks sites={acceptedBy} />. To cut it off, remove it from each site and deploy that site.
              </p>
            </Notice>
          ) : null}
          {awaitingAccess.length > 0 || awaitingRemoval.length > 0 ? (
            <Notice title="Waiting for a deploy" tone="warning">
              {awaitingAccess.length > 0 ? (
                <p>
                  Can&apos;t connect until you deploy <SiteLinks sites={awaitingAccess} />.
                </p>
              ) : null}
              {awaitingRemoval.length > 0 ? (
                <p>
                  Can still connect until you deploy <SiteLinks sites={awaitingRemoval} />.
                </p>
              ) : null}
            </Notice>
          ) : null}
        </div>

        {client.enabled && configs.length > 0 ? (
          <Disclosure
            defaultOpen={neverConnected}
            description="QR code or config file. Both contain this client's private key."
            title="Set up a device"
          >
            <ClientConfigPicker configs={configs} />
          </Disclosure>
        ) : null}

        <section>
          <h2 className="mb-3">Sites</h2>
          <ClientSiteTable
            busy={addToSite.isPending || removeFromSite.isPending}
            connections={liveConnections}
            linkedSiteIds={linkedSiteIds}
            onAdd={(site) => addToSite.mutate({ clientId: client.id, siteId: site.id })}
            onRemove={(site) => removeFromSite.mutate({ clientId: client.id, siteId: site.id })}
            sites={sites}
          />
        </section>
      </div>
    </>
  );
};

/** "Cabin, Studio and Home office", each linking to its page, where it can be deployed. */
const SiteLinks: FC<{ sites: Site[] }> = ({ sites }) =>
  sites.map((site, index): ReactNode => {
    const separator = index === 0 ? "" : index === sites.length - 1 ? " and " : ", ";
    return (
      <Fragment key={site.id}>
        {separator}
        <NextLink className="font-medium text-accent underline-offset-4 hover:underline" href={`/sites/${site.id}`}>
          {site.name}
        </NextLink>
      </Fragment>
    );
  });
