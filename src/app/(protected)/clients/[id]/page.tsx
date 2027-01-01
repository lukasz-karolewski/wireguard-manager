import type { FC } from "react";

import { ClientDetail } from "~/components/app/ClientDetail";
import { api } from "~/trpc/server";

interface ClientDetailPageProps {
  params: Promise<{ id: string }>;
}

const ClientDetailPage: FC<ClientDetailPageProps> = async ({ params }) => {
  const { id } = await params;
  const clientId = Number(id);
  const [clientData, connections, sites] = await Promise.all([
    api.client.get.query({ id: clientId }),
    api.client.getConnections.query({ id: clientId }),
    api.site.getAll.query(),
  ]);

  return <ClientDetail clientData={clientData} connections={connections} sites={sites} />;
};

export default ClientDetailPage;
