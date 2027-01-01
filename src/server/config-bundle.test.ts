// @vitest-environment node
import { beforeEach, describe, expect, test, vi } from "vitest";

import { api } from "~/trpc/server";
import { configBundleResponse } from "./config-bundle";

vi.mock("~/trpc/server", () => ({ api: { client: { get: { query: vi.fn() } } } }));

const query = vi.mocked(api.client.get.query);

function entry(id: number, name: string) {
  return {
    configs: [
      { type: "localOnly", value: `local ${id}` },
      { type: "allTraffic", value: `all ${id}` },
    ],
    site: { id, name },
  };
}

function givenClient(name: string, configs: ReturnType<typeof entry>[]) {
  query.mockResolvedValue({ client: { name }, configs } as unknown as Awaited<ReturnType<typeof query>>);
}

/** Reads entry names from the zip's central directory. */
async function entryNames(response: Response): Promise<string[]> {
  const zip = Buffer.from(await response.arrayBuffer());
  const end = zip.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
  let offset = zip.readUInt32LE(end + 16);
  return Array.from({ length: zip.readUInt16LE(end + 10) }, () => {
    const nameEnd = offset + 46 + zip.readUInt16LE(offset + 28);
    const name = zip.toString("utf-8", offset + 46, nameEnd);
    offset = nameEnd + zip.readUInt16LE(offset + 30) + zip.readUInt16LE(offset + 32);
    return name;
  }).sort();
}

const filenameOf = (response: Response) =>
  decodeURIComponent(response.headers.get("Content-Disposition")?.split("filename*=UTF-8''")[1] ?? "");

const files = (prefix: string) => [`${prefix}-local_only.conf`, `${prefix}-redirect_all.conf`];

beforeEach(() => {
  vi.clearAllMocks();
});

describe("configBundleResponse", () => {
  test("zips only the requested site's files, without a folder", async () => {
    givenClient("phone", [entry(1, "Cabin"), entry(2, "Home")]);

    const response = await configBundleResponse(7, 2);

    expect(query).toHaveBeenCalledWith({ id: 7 });
    expect(response.headers.get("Content-Type")).toBe("application/zip");
    expect(filenameOf(response)).toBe("wg-config_phone_at_Home.zip");
    expect(await entryNames(response)).toEqual(files("Home"));
  });

  test("puts each site in its own folder when no site is given", async () => {
    givenClient("phone", [entry(1, "Cabin"), entry(2, "Home")]);

    const response = await configBundleResponse(7);

    expect(filenameOf(response)).toBe("wg-config_phone_all-sites.zip");
    expect(await entryNames(response)).toEqual([...files("Cabin/Cabin"), ...files("Home/Home")]);
  });

  test.each(["Home", "home"])("keeps a second site named %j apart from Home", async (secondName) => {
    givenClient("phone", [entry(1, "Home"), entry(2, secondName)]);

    const names = await entryNames(await configBundleResponse(7));

    expect(names).toEqual([...files(`${secondName} (2)/${secondName}`), ...files("Home/Home")].sort());
  });

  test.each(["a/b", "a\\b", "a//\\b"])("adds no folders for slashes in the site name %j", async (siteName) => {
    givenClient("phone", [entry(1, siteName)]);

    expect(await entryNames(await configBundleResponse(7))).toEqual(files("a-b/a-b"));
    expect(await entryNames(await configBundleResponse(7, 1))).toEqual(files("a-b"));
  });

  test("handles non-ASCII client and site names", async () => {
    givenClient("Łukasz 📱", [entry(1, "Büro Łódź")]);

    const response = await configBundleResponse(7, 1);

    expect(response.status).toBe(200);
    expect(filenameOf(response)).toBe("wg-config_Łukasz 📱_at_Büro Łódź.zip");
    expect(await entryNames(response)).toEqual(files("Büro Łódź"));
  });

  test("returns 404 for a site the client has no config on", async () => {
    givenClient("phone", [entry(1, "Cabin")]);

    expect((await configBundleResponse(7, 99)).status).toBe(404);
  });

  test("returns 404 for a client with no configs", async () => {
    givenClient("phone", []);

    expect((await configBundleResponse(7)).status).toBe(404);
  });
});
