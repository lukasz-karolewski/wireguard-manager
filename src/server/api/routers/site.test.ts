import { beforeEach, describe, expect, test, vi } from "vitest";
import { type AgentStreamEvent, subscribeToSite } from "~/server/agent/events";
import type { TrpcContext } from "~/server/api/trpc";

import { compute_hash } from "~/server/utils/common";
import { runCommand, wgGenkey, wgPubkey } from "~/server/utils/execShellCommand";
import { ActionType } from "~/server/utils/types";
import { siteRouter } from "./site";

vi.mock("server-only", () => ({}));
vi.mock("~/auth", () => ({ auth: {} }));
vi.mock("~/server/db", () => ({ db: {} }));
vi.mock("~/server/utils/common", async (importActual) => ({
  ...(await importActual<typeof import("~/server/utils/common")>()),
  generateWgServerConfig: vi.fn(() => "[Interface]\nPrivateKey = secret-config-marker\n"),
}));
vi.mock("~/server/utils/execShellCommand", () => ({
  runCommand: vi.fn(),
  wgGenkey: vi.fn(),
  wgPubkey: vi.fn(),
}));

const RENDERED_CONFIG = "[Interface]\nPrivateKey = secret-config-marker\n";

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
      dns: "8.8.8.8",
      dns_pihole: "192.168.0.2",
      endpointAddress: "172.16.0.1",
      id: 1,
      interface_name: "wg1",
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
        DNS: "8.8.8.8",
        endpointAddress: "172.16.0.1",
        id: 1,
        interfaceName: "wg1",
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
          { clients: [], id: 1, name: "Site 1", Release: [] },
          { clients: [], id: 2, name: "Site 2", Release: [] },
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
      ["create", "interface_name", "wg0;id"],
      ["update", "interface_name", "../etc/passwd"],
      ["create", "interface_name", "-wg0"],
      ["update", "interface_name", "wg 0"],
      ["create", "interface_name", "a-very-long-interface-name"],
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

      await createCaller(db).create({ ...base, private_key: PRIVATE_KEY });

      expect(wgPubkey).toHaveBeenCalledWith(PRIVATE_KEY);
      expect(tx.site.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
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

  describe("deploy", () => {
    function setup(overrides: { latestRelease?: { hash: string } | null } = {}) {
      const site = { clients: [], id: 1, interfaceName: "wg0", name: "Site 1" };
      const createdRelease = { id: 7, status: "pending" };
      const db = {
        auditLog: { create: vi.fn().mockResolvedValue({}) },
        release: {
          create: vi.fn().mockResolvedValue(createdRelease),
          findFirst: vi.fn().mockResolvedValue(overrides.latestRelease ?? null),
        },
        settings: { findMany: vi.fn().mockResolvedValue([]) },
        site: {
          findFirstOrThrow: vi.fn().mockResolvedValue(site),
          findMany: vi.fn().mockResolvedValue([]),
        },
      };
      return { caller: createCaller(db), createdRelease, db };
    }

    test("creates a pending release holding the rendered config and its hash", async () => {
      const { caller, createdRelease, db } = setup();

      const result = await caller.deploy({ id: 1 });

      expect(result).toEqual(createdRelease);
      expect(db.release.create).toHaveBeenCalledWith({
        data: {
          createdById: "user-1",
          data: RENDERED_CONFIG,
          hash: compute_hash(RENDERED_CONFIG),
          SiteId: 1,
          status: "pending",
        },
      });
    });

    test("records the deploy in the audit log", async () => {
      const { caller, db } = setup();

      await caller.deploy({ id: 1 });

      expect(db.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          actionType: ActionType.DEPLOY,
          changedModel: "site",
          changedModelId: 1,
          createdById: "user-1",
        }),
      });
    });

    test("pushes the new release to the site's open agent streams, and not to other sites'", async () => {
      const { caller } = setup();
      const site1: AgentStreamEvent[] = [];
      const site2: AgentStreamEvent[] = [];
      const unsubscribe = [
        subscribeToSite(1, (event) => site1.push(event)),
        subscribeToSite(2, (event) => site2.push(event)),
      ];

      await caller.deploy({ id: 1 });
      for (const off of unsubscribe) off();

      expect(site1).toEqual([{ release: { hash: compute_hash(RENDERED_CONFIG), releaseId: 7 }, type: "release" }]);
      expect(site2).toEqual([]);
    });

    test("pushes nothing when the release cannot be created", async () => {
      const { caller, db } = setup();
      db.release.create.mockRejectedValueOnce(new Error("db down"));
      const events: AgentStreamEvent[] = [];
      const unsubscribe = subscribeToSite(1, (event) => events.push(event));

      await expect(caller.deploy({ id: 1 })).rejects.toThrow("db down");
      unsubscribe();

      expect(events).toEqual([]);
    });

    test("never shells out to reach the site", async () => {
      const { caller } = setup();

      await caller.deploy({ id: 1 });

      expect(runCommand).not.toHaveBeenCalled();
    });
  });

  describe("get", () => {
    function setup(latestRelease: { data: string; hash: string } | null) {
      const site = { clients: [], id: 1, interfaceName: "wg0", name: "Site 1" };
      const db = {
        release: { findFirst: vi.fn().mockResolvedValue(latestRelease) },
        settings: { findMany: vi.fn().mockResolvedValue([]) },
        site: {
          findFirstOrThrow: vi.fn().mockResolvedValue(site),
          findMany: vi.fn().mockResolvedValue([]),
        },
        user: { findFirst: vi.fn().mockResolvedValue({ defaultSiteId: 1 }) },
      };
      return createCaller(db);
    }

    test("reports pending changes when nothing has been deployed yet", async () => {
      const result = await setup(null).get({ id: 1 });

      expect(result.config).toBe(RENDERED_CONFIG);
      expect(result.deployedConfig).toBe("");
      expect(result.site.configChanged).toBe(true);
    });

    test("reports pending changes when the latest release differs from the rendered config", async () => {
      const result = await setup({ data: "old config", hash: compute_hash("old config") }).get({ id: 1 });

      expect(result.deployedConfig).toBe("old config");
      expect(result.site.configChanged).toBe(true);
    });

    test("reports up to date when the latest release matches the rendered config", async () => {
      const result = await setup({ data: RENDERED_CONFIG, hash: compute_hash(RENDERED_CONFIG) }).get({ id: 1 });

      expect(result.site.configChanged).toBe(false);
      expect(result.site.isDefault).toBe(true);
    });
  });

  describe("getAll needsUpdate", () => {
    test("compares each site's rendered config with its latest release", async () => {
      const db = {
        settings: { findFirst: vi.fn().mockResolvedValue({ name: "wg_network", value: "172.16.0.0/16" }) },
        site: {
          findMany: vi.fn().mockResolvedValue([
            { clients: [], id: 1, name: "Never deployed", Release: [] },
            { clients: [], id: 2, name: "Stale", Release: [{ hash: compute_hash("old") }] },
            { clients: [], id: 3, name: "Current", Release: [{ hash: compute_hash(RENDERED_CONFIG) }] },
          ]),
        },
        user: { findFirst: vi.fn().mockResolvedValue(null) },
      };

      const sites = await createCaller(db).getAll();

      expect(sites.map((site) => [site.name, site.needsUpdate])).toEqual([
        ["Never deployed", true],
        ["Stale", true],
        ["Current", false],
      ]);
      for (const site of sites) expect(site).not.toHaveProperty("Release");
    });

    test("lists sites before the wg_network setting is configured", async () => {
      const { generateWgServerConfig } =
        await vi.importActual<typeof import("~/server/utils/common")>("~/server/utils/common");
      const { generateWgServerConfig: mocked } = await import("~/server/utils/common");
      vi.mocked(mocked).mockImplementationOnce(generateWgServerConfig);
      const db = {
        settings: { findFirst: vi.fn().mockResolvedValue(null) },
        site: {
          findMany: vi
            .fn()
            .mockResolvedValue([{ clients: [], id: 1, name: "Site 1", privateKey: PRIVATE_KEY, Release: [] }]),
        },
        user: { findFirst: vi.fn().mockResolvedValue(null) },
      };

      const sites = await createCaller(db).getAll();

      expect(sites).toEqual([expect.objectContaining({ id: 1, needsUpdate: undefined })]);
    });
  });
});
