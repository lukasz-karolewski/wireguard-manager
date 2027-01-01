import { ZipArchive } from "archiver";

import { clientConfigToString } from "~/server/utils/types";
import { api } from "~/trpc/server";

/** Site names are free text, so keep them from adding folders or characters Windows rejects. */
const safeName = (name: string) => name.replaceAll(/[\\/:*?"<>|\p{Cc}]+/gu, "-");

/** Zips every config variant of a client: one site's files, or a folder per site when no site is given. */
export async function configBundleResponse(clientId: number, siteId?: number): Promise<Response> {
  const { client, configs } = await api.client.get.query({ id: clientId });
  const bundled = siteId === undefined ? configs : configs.filter(({ site }) => site.id === siteId);
  const [first] = bundled;
  if (!first) return new Response("Not found", { status: 404 });

  const archive = new ZipArchive();
  const folders = new Set<string>();
  for (const { configs: variants, site } of bundled) {
    const siteName = safeName(site.name);
    let folder = "";
    if (siteId === undefined) {
      // Two sites may share a name; compare without case, as Windows and macOS do.
      const unique = folders.has(siteName.toLowerCase()) ? `${siteName} (${site.id})` : siteName;
      folders.add(unique.toLowerCase());
      folder = `${unique}/`;
    }
    for (const { type, value } of variants) {
      const variant = clientConfigToString(type).replaceAll(" ", "_");
      archive.append(Buffer.from(value, "utf-8"), { name: `${folder}${siteName}-${variant}.conf` });
    }
  }
  await archive.finalize();

  const scope = siteId === undefined ? "all-sites" : `at_${safeName(first.site.name)}`;
  const filename = `wg-config_${safeName(client.name)}_${scope}.zip`;
  return new Response(archive as unknown as ReadableStream, {
    headers: {
      // Headers only carry Latin-1, so names go percent-encoded.
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(filename)}`,
      "Content-Type": "application/zip",
    },
  });
}
