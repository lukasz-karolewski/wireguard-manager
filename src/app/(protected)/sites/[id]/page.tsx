import type { FC } from "react";

import { SiteDetail } from "~/components/app/SiteDetail";
import { api } from "~/trpc/server";

interface SiteDetailPageProps {
  params: Promise<{ id: string }>;
}

const SiteDetailPage: FC<SiteDetailPageProps> = async ({ params }) => {
  const { id } = await params;
  const siteId = Number(id);
  const [data, enrollment, settings] = await Promise.all([
    api.site.get.query({ id: siteId }),
    api.agent.getEnrollment.query({ siteId }),
    api.settings.getAllSettings.query(),
  ]);

  return <SiteDetail agentEndpointSet={Boolean(settings.agent_endpoint)} data={data} enrollment={enrollment} />;
};

export default SiteDetailPage;
