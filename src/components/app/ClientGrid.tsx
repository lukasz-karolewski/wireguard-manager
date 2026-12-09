import { DevicePhoneMobileIcon } from "@heroicons/react/24/outline";
import type { FC } from "react";

import { EmptyState } from "~/components/ui/empty-state";
import type { RouterOutputs } from "~/trpc/shared";

import { AddClientButton } from "./AddClientButton";
import { ClientItem } from "./ClientItem";

interface ClientGridProps {
  clients: RouterOutputs["client"]["getAll"];
  defaultSite: RouterOutputs["site"]["getDefault"];
}

export const ClientGrid: FC<ClientGridProps> = ({ clients, defaultSite }) => {
  if (clients.length === 0) {
    return (
      <EmptyState
        action={<AddClientButton variant="secondary" />}
        description="Clients are the devices that connect to your sites. Each one gets its own keys and config."
        icon={<DevicePhoneMobileIcon />}
        title="No clients yet"
      />
    );
  }

  return (
    <div className="grid w-full min-w-0 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
      {clients.map((client) => (
        <div className="min-w-0" key={client.id}>
          <ClientItem client={client} defaultSite={defaultSite} />
        </div>
      ))}
    </div>
  );
};
