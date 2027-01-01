import { configBundleResponse } from "~/server/config-bundle";

export async function POST(_req: Request, props: { params: Promise<{ clientId: string; siteId: string }> }) {
  const { clientId, siteId } = await props.params;
  return configBundleResponse(Number(clientId), Number(siteId));
}
