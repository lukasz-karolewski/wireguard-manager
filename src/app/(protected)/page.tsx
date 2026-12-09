import type { FC } from "react";

import { AddClientButton } from "~/components/app/AddClientButton";
import { ClientFilter } from "~/components/app/ClientFilter";
import { ClientGrid } from "~/components/app/ClientGrid";
import { ClientSearch } from "~/components/app/ClientSearch";
import PageHeader from "~/components/ui/page-header";
import { api } from "~/trpc/server";
import { plural } from "~/utils";

interface ClientListPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const ClientListPage: FC<ClientListPageProps> = async ({ searchParams }) => {
  const { search, showOnlyMine } = await searchParams;
  const searchValue = typeof search === "string" ? search : "";
  const showOnlyMineValue = showOnlyMine !== "false"; // default to true

  const [clients, defaultSite] = await Promise.all([
    api.client.getAll.query({
      search: searchValue,
      showOnlyMine: showOnlyMineValue,
    }),
    api.site.getDefault.query(),
  ]);

  return (
    <>
      <PageHeader
        description={`${clients.length} ${plural(clients.length, "client")}${showOnlyMineValue ? " owned by you" : ""}`}
        title="Clients"
      >
        <ClientFilter />
        <ClientSearch defaultValue={searchValue} />
        <AddClientButton />
      </PageHeader>

      <ClientGrid clients={clients} defaultSite={defaultSite} />
    </>
  );
};

export default ClientListPage;
