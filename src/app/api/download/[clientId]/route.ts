import { configBundleResponse } from "~/server/config-bundle";

export async function POST(_req: Request, props: { params: Promise<{ clientId: string }> }) {
  const { clientId } = await props.params;
  return configBundleResponse(Number(clientId));
}
