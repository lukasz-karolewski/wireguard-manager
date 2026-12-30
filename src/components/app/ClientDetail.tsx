"use client";

import NiceModal from "@ebay/nice-modal-react";
import { ArrowDownTrayIcon } from "@heroicons/react/24/outline";
import { useRouter } from "next/navigation";
import { type FC, useState } from "react";

import { api } from "~/trpc/react";
import type { RouterOutputs } from "~/trpc/shared";
import { downloadAllConfigsForSite, formatDateWithTime } from "~/utils";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { InfoCard } from "../ui/info-card";
import PageHeader from "../ui/page-header";
import { AddEditClientModal, mapClientForEdit } from "./AddEditClientModal";
import { ClientPresharedKey } from "./ClientPresharedKey";
import { ConfigGrid } from "./ConfigGrid";
import { SiteCard } from "./SiteCard";

interface ClientDetailProps {
  clientData: RouterOutputs["client"]["get"];
  sites: RouterOutputs["site"]["getAll"];
}

export const ClientDetail: FC<ClientDetailProps> = ({ clientData, sites }) => {
  const router = useRouter();
  const [show, setShowConfig] = useState<"config" | "qr">("qr");

  const refresh = () => {
    router.refresh();
  };

  const { mutate: disableClient } = api.client.disable.useMutation({ onSuccess: refresh });
  const { mutate: enableClient } = api.client.enable.useMutation({ onSuccess: refresh });
  const { mutate: addToSite } = api.client.addToSite.useMutation({ onSuccess: refresh });
  const { mutate: removeFromSite } = api.client.removeFromSite.useMutation({ onSuccess: refresh });

  async function onEdit() {
    await NiceModal.show(AddEditClientModal, {
      client: mapClientForEdit(clientData.client),
    });
    router.refresh();
  }

  return (
    <>
      <PageHeader
        description={
          clientData.client.enabled ? (
            `Owned by ${clientData.client.owner.name ?? clientData.client.owner.email}`
          ) : (
            <Badge variant="neutral">Disabled</Badge>
          )
        }
        parents={[{ href: "/", label: "Clients" }]}
        title={clientData.client.name}
      >
        {clientData.client.enabled && (
          <Button
            onClick={() => {
              setShowConfig(show === "qr" ? "config" : "qr");
            }}
            variant="ghost"
          >
            {show === "qr" ? "Show configs" : "Show QR codes"}
          </Button>
        )}
        <Button onClick={onEdit} variant="ghost">
          Edit
        </Button>
        {clientData.client.enabled && (
          <Button
            onClick={() => {
              disableClient({ id: clientData.client.id });
            }}
            variant="secondary"
          >
            Disable
          </Button>
        )}
        {!clientData.client.enabled && (
          <Button
            onClick={() => {
              enableClient({ id: clientData.client.id });
            }}
            variant="default"
          >
            Enable
          </Button>
        )}
      </PageHeader>

      <div className="mb-8">
        <InfoCard
          items={[
            {
              label: "Created",
              value: formatDateWithTime(clientData.client.createdAt),
            },
            {
              label: "Created by",
              value: `${clientData.client.createdBy.name} (${clientData.client.createdBy.email})`,
            },
            {
              label: "Last updated",
              value: formatDateWithTime(clientData.client.updatedAt),
            },
          ]}
        />
      </div>

      {clientData.client.enabled && (
        <div className="flex flex-col gap-4">
          <h2>Sites</h2>
          {[...sites]
            .sort((a, b) => (a.isDefault === b.isDefault ? 0 : a.isDefault ? -1 : 1))
            .map((site) => {
              const siteConfigs = clientData.configs.find((c) => c.site.id === site.id);

              return siteConfigs ? (
                <SiteCard
                  actions={
                    <div className="flex items-center gap-2">
                      <Button
                        onClick={() => {
                          downloadAllConfigsForSite(clientData.client.id, site.id);
                        }}
                        size="sm"
                        variant="ghost"
                      >
                        <ArrowDownTrayIcon />
                        <span className="hidden sm:inline">Download configs</span>
                      </Button>
                      <Button
                        onClick={() => {
                          removeFromSite({ clientId: clientData.client.id, siteId: site.id });
                        }}
                        size="sm"
                        variant="ghost"
                      >
                        <span className="hidden sm:inline">Remove from site</span>
                        <span className="sm:hidden">Remove</span>
                      </Button>
                    </div>
                  }
                  isActive={true}
                  isInitiallyOpen={false}
                  key={site.id}
                  site={site}
                >
                  <ConfigGrid clientName={clientData.client.name} configs={siteConfigs.configs} show={show} />
                </SiteCard>
              ) : (
                <SiteCard
                  actions={
                    <Button
                      onClick={() => {
                        addToSite({ clientId: clientData.client.id, siteId: site.id });
                      }}
                      size="sm"
                      variant="secondary"
                    >
                      Add to site
                    </Button>
                  }
                  isActive={false}
                  key={site.id}
                  site={site}
                />
              );
            })}
        </div>
      )}

      <div className="mt-8">
        <ClientPresharedKey client={clientData.client} />
      </div>
    </>
  );
};
