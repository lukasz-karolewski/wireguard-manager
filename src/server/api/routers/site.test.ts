import { beforeEach, describe, expect, test, vi } from "vitest";
import type { TrpcContext } from "~/server/api/trpc";

import { runCommand, wgGenkey, wgPubkey } from "~/server/utils/execShellCommand";
import { siteRouter } from "./site";

vi.mock("server-only", () => ({}));
vi.mock("~/auth", () => ({ auth: {} }));
vi.mock("~/server/db", () => ({ db: {} }));
vi.mock("~/server/utils/execShellCommand", () => ({
  runCommand: vi.fn(),
  shellQuote: (v: string) => `'${v}'`,
  wgGenkey: vi.fn(),
  wgPubkey: vi.fn(),
}));

// Real-format WireGuard keys (generated with `wg genkey | wg pubkey`)
const PRIVATE_KEY = "2MFTeIfiwt1UdMfPpkFPZPayaXnJpEG8EZ2M6GKeaGE=";
const PUBLIC_KEY = "ewGJcV0JRgH3IZ1DBo7gpNETPA0WEuOAzSVaT86iMDE=";
const MALICIOUS_KEY = `";touch /tmp/x;echo "`.padEnd(44, "a");

beforeEach(() => {
  vi.clearAllMocks();
});

function createCaller(db: Record<string, unknown>) {
  const ctx = { db, headers: new Headers(), session: { user: { id: "user-1" } } };
  return siteRouter.createCaller(ctx as unknown as TrpcContext);
}

describe("siteRouter", () => {
  test("create should create a new site and mark it as default", async () => {
    const createdSite = { id: 1, name: "Site 1" };
    const tx = {
      auditLog: { create: vi.fn().mockResolvedValue({}) },
      site: { create: vi.fn().mockResolvedValue(createdSite) },
      user: { update: vi.fn().mockResolvedValue({}) },
    };
    const db = { $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)) };

    const result = await createCaller(db).create({
      config_path: "/path/to/config",
      dns: "8.8.8.8",
      dns_pihole: "192.168.0.2",
      endpointAddress: "172.16.0.1",
      id: 1,
      listenPort: 51_820,
      localAddresses: "192.168.0.1,10.0.0.0/24",
      markAsDefault: true,
      name: "Site 1",
      public_key: PUBLIC_KEY,
    });

    expect(result).toEqual(createdSite);
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.site.create).toHaveBeenCalledWith({
      data: {
        configPath: "/path/to/config",
        DNS: "8.8.8.8",
        endpointAddress: "172.16.0.1",
        hostname: undefined,
        id: 1,
        listenPort: 51_820,
        localAddresses: "192.168.0.1, 10.0.0.0/24",
        name: "Site 1",
        piholeDNS: "192.168.0.2",
        postDown: undefined,
        postUp: undefined,
        privateKey: null,
        publicKey: PUBLIC_KEY,
      },
    });
    expect(tx.user.update).toHaveBeenCalledWith({
      data: { defaultSiteId: 1 },
      where: { id: "user-1" },
    });
    expect(tx.auditLog.create).toHaveBeenCalledTimes(1);
  });

  test("getAll should return all sites with default flag and assigned network", async () => {
    const db = {
      settings: { findFirst: vi.fn().mockResolvedValue({ name: "wg_network", value: "172.16.0.0/16" }) },
      site: {
        findMany: vi.fn().mockResolvedValue([
          { clients: [], hostname: null, id: 1, name: "Site 1" },
          { clients: [], hostname: null, id: 2, name: "Site 2" },
        ]),
      },
      user: { findFirst: vi.fn().mockResolvedValue({ defaultSiteId: 2 }) },
    };

    const sites = await createCaller(db).getAll();

    expect(db.settings.findFirst).toHaveBeenCalledWith({ where: { name: "wg_network" } });
    expect(sites).toEqual([
      expect.objectContaining({ assignedNetwork: "172.16.1.0/24", id: 1, isDefault: false, name: "Site 1" }),
      expect.objectContaining({ assignedNetwork: "172.16.2.0/24", id: 2, isDefault: true, name: "Site 2" }),
    ]);
  });

  describe("input validation", () => {
    const base = { endpointAddress: "172.16.0.1", id: 1, name: "Site 1" };
    const dbWithoutAccess = { $transaction: vi.fn() };

    function expectNoCommandsOrWrites() {
      expect(wgPubkey).not.toHaveBeenCalled();
      expect(wgGenkey).not.toHaveBeenCalled();
      expect(runCommand).not.toHaveBeenCalled();
      expect(dbWithoutAccess.$transaction).not.toHaveBeenCalled();
    }

    test.each([
      ["create", "private_key", MALICIOUS_KEY],
      ["update", "private_key", MALICIOUS_KEY],
      ["create", "public_key", MALICIOUS_KEY],
      ["update", "public_key", MALICIOUS_KEY],
      ["create", "hostname", "-oProxyCommand=id"],
      ["update", "hostname", "-oProxyCommand=id"],
      ["create", "hostname", "host;id"],
      ["update", "hostname", "$(id)"],
      ["create", "config_path", '/etc/wg0.conf"; id; echo "'],
      ["update", "config_path", "/etc/wireguard/a b.conf"],
      ["create", "config_path", "relative/wg0.conf"],
      ["update", "config_path", "/etc/wg0.conf;id"],
    ] as const)("%s rejects malicious %s", async (procedure, field, value) => {
      const caller = createCaller(dbWithoutAccess);
      const input = { ...base, [field]: value };

      await expect(caller[procedure](input)).rejects.toThrow();
      expectNoCommandsOrWrites();
    });

    test("create passes a valid private key to wgPubkey via the helper, not a shell", async () => {
      vi.mocked(wgPubkey).mockResolvedValue(PUBLIC_KEY);
      const tx = {
        auditLog: { create: vi.fn().mockResolvedValue({}) },
        site: { create: vi.fn().mockResolvedValue({ id: 1 }) },
        user: { update: vi.fn() },
      };
      const db = { $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)) };

      await createCaller(db).create({ ...base, hostname: "user@host.example.com", private_key: PRIVATE_KEY });

      expect(wgPubkey).toHaveBeenCalledWith(PRIVATE_KEY);
      expect(tx.site.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          hostname: "user@host.example.com",
          privateKey: PRIVATE_KEY,
          publicKey: PUBLIC_KEY,
        }),
      });
    });
  });

  describe("update key handling", () => {
    const base = { endpointAddress: "172.16.0.1", id: 1, name: "Site 1" };
    const NEW_PRIVATE_KEY = "GBUSbmGwQKVjhM3HkcyEyPKSaV2fJl9yGx3d6RnJm10=";

    function setup() {
      const tx = {
        auditLog: { create: vi.fn().mockResolvedValue({}) },
        site: { update: vi.fn().mockResolvedValue({ id: 1 }) },
      };
      const db = { $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)) };
      return { caller: createCaller(db), tx };
    }

    test("stores a given private key and derives the public key", async () => {
      vi.mocked(wgPubkey).mockResolvedValue(PUBLIC_KEY);
      const { caller, tx } = setup();

      await caller.update({ ...base, private_key: PRIVATE_KEY });

      expect(wgPubkey).toHaveBeenCalledWith(PRIVATE_KEY);
      expect(wgGenkey).not.toHaveBeenCalled();
      expect(tx.site.update).toHaveBeenCalledWith({
        data: expect.objectContaining({ privateKey: PRIVATE_KEY, publicKey: PUBLIC_KEY }),
        where: { id: 1 },
      });
    });

    test("stores a given public key and clears the private key", async () => {
      const { caller, tx } = setup();

      await caller.update({ ...base, public_key: PUBLIC_KEY });

      expect(wgGenkey).not.toHaveBeenCalled();
      expect(wgPubkey).not.toHaveBeenCalled();
      expect(tx.site.update).toHaveBeenCalledWith({
        data: expect.objectContaining({ privateKey: "", publicKey: PUBLIC_KEY }),
        where: { id: 1 },
      });
    });

    test("rotates the keypair when both keys are explicitly sent empty", async () => {
      vi.mocked(wgGenkey).mockResolvedValue(NEW_PRIVATE_KEY);
      vi.mocked(wgPubkey).mockResolvedValue(PUBLIC_KEY);
      const { caller, tx } = setup();

      await caller.update({ ...base, private_key: "", public_key: "" });

      expect(wgGenkey).toHaveBeenCalledTimes(1);
      expect(wgPubkey).toHaveBeenCalledWith(NEW_PRIVATE_KEY);
      expect(tx.site.update).toHaveBeenCalledWith({
        data: expect.objectContaining({ privateKey: NEW_PRIVATE_KEY, publicKey: PUBLIC_KEY }),
        where: { id: 1 },
      });
    });

    test("leaves keys untouched when both key fields are omitted", async () => {
      const { caller, tx } = setup();

      await caller.update(base);

      expect(wgGenkey).not.toHaveBeenCalled();
      expect(wgPubkey).not.toHaveBeenCalled();
      expect(tx.site.update).toHaveBeenCalledTimes(1);
      const { data } = tx.site.update.mock.calls[0]![0] as { data: Record<string, unknown> };
      expect(data).not.toHaveProperty("privateKey");
      expect(data).not.toHaveProperty("publicKey");
    });
  });
});
