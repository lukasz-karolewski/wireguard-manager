import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { type AgentStreamEvent, subscribeToSite } from "~/server/agent/events";
import type { TrpcContext } from "~/server/api/trpc";

import { compute_hash, generateWgServerConfig } from "~/server/utils/common";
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
const OTHER_PUBLIC_KEY = "Y2FiaW5QdWJsaWNLZXlBQUFBQUFBQUFBQUFBQUFBQUE=";
const WG_NETWORK = { name: "wg_network", value: "172.16.0.0/16" };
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
        publicKey: PUBLIC_KEY,
      },
    });
    expect(tx.user.update).toHaveBeenCalledWith({
      data: { defaultSiteId: 1 },
      where: { id: "user-1" },
    });
    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ actionType: ActionType.CREATE, changedModel: "site", changedModelId: 1 }),
    });
  });

  test("getAll should return all sites with default flag and assigned network", async () => {
    const db = {
      release: { findMany: vi.fn().mockResolvedValue([]) },
      settings: { findMany: vi.fn().mockResolvedValue([WG_NETWORK]) },
      site: {
        findMany: vi.fn().mockResolvedValue([
          { clients: [], id: 1, name: "Site 1" },
          { clients: [], id: 2, name: "Site 2" },
        ]),
      },
      sitePresharedKey: { findMany: vi.fn().mockResolvedValue([]) },
      user: { findFirst: vi.fn().mockResolvedValue({ defaultSiteId: 2 }) },
    };

    const sites = await createCaller(db).getAll();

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
  });

  describe("site keys live on the site", () => {
    const base = { endpointAddress: "172.16.0.1", id: 1, name: "Site 1" };

    function setupCreate() {
      const tx = {
        auditLog: { create: vi.fn().mockResolvedValue({}) },
        site: { create: vi.fn().mockResolvedValue({ id: 1 }) },
        user: { update: vi.fn() },
      };
      const db = { $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)) };
      return { caller: createCaller(db), tx };
    }

    function setupUpdate(site: { agent: null | { id: number }; publicKey: null | string }) {
      const tx = {
        auditLog: { create: vi.fn().mockResolvedValue({}) },
        site: {
          findUniqueOrThrow: vi.fn().mockResolvedValue({ id: 1, ...site }),
          update: vi.fn().mockResolvedValue({ id: 1 }),
        },
      };
      const db = { $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)) };
      return { caller: createCaller(db), tx };
    }

    const writtenData = (mock: ReturnType<typeof vi.fn>) =>
      (mock.mock.calls[0]![0] as { data: Record<string, unknown> }).data;

    test("creating a site without a key neither generates nor stores one", async () => {
      const { caller, tx } = setupCreate();

      await caller.create(base);

      expect(wgGenkey).not.toHaveBeenCalled();
      expect(wgPubkey).not.toHaveBeenCalled();
      const data = writtenData(tx.site.create);
      expect(data.publicKey).toBeNull();
      expect(data).not.toHaveProperty("privateKey");
    });

    test("a private key sent with a new site is never stored", async () => {
      const { caller, tx } = setupCreate();

      await caller.create({ ...base, private_key: PRIVATE_KEY, public_key: PUBLIC_KEY } as typeof base);

      expect(JSON.stringify(tx.site.create.mock.calls)).not.toContain(PRIVATE_KEY);
      expect(writtenData(tx.site.create).publicKey).toBe(PUBLIC_KEY);
    });

    test("an empty public key is stored as no key, never as an empty string", async () => {
      const { caller, tx } = setupCreate();

      await caller.create({ ...base, public_key: "" });

      expect(writtenData(tx.site.create).publicKey).toBeNull();
    });

    test("editing a site without an agent can set its public key", async () => {
      const { caller, tx } = setupUpdate({ agent: null, publicKey: null });

      await caller.update({ ...base, public_key: PUBLIC_KEY });

      expect(writtenData(tx.site.update).publicKey).toBe(PUBLIC_KEY);
      expect(writtenData(tx.site.update)).not.toHaveProperty("privateKey");
    });

    test("clearing the public key of a site without an agent stores no key", async () => {
      const { caller, tx } = setupUpdate({ agent: null, publicKey: PUBLIC_KEY });

      await caller.update({ ...base, public_key: "" });

      expect(writtenData(tx.site.update).publicKey).toBeNull();
    });

    test.each([
      ["replaced", OTHER_PUBLIC_KEY],
      ["cleared", ""],
    ])("an enrolled site's public key cannot be %s by editing it", async (_change, publicKey) => {
      const { caller, tx } = setupUpdate({ agent: { id: 1 }, publicKey: PUBLIC_KEY });

      await expect(caller.update({ ...base, public_key: publicKey })).rejects.toMatchObject({ code: "CONFLICT" });
      expect(tx.site.update).not.toHaveBeenCalled();
      expect(tx.auditLog.create).not.toHaveBeenCalled();
    });

    test("editing an enrolled site with its unchanged public key saves the other fields", async () => {
      const { caller, tx } = setupUpdate({ agent: { id: 1 }, publicKey: PUBLIC_KEY });

      await caller.update({ ...base, name: "Renamed", public_key: PUBLIC_KEY });

      expect(writtenData(tx.site.update)).toMatchObject({ name: "Renamed" });
    });

    test("leaves the key untouched when the public key field is omitted", async () => {
      const { caller, tx } = setupUpdate({ agent: { id: 1 }, publicKey: PUBLIC_KEY });

      await caller.update(base);

      const data = writtenData(tx.site.update);
      expect(data).not.toHaveProperty("privateKey");
      expect(data).not.toHaveProperty("publicKey");
      expect(tx.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ actionType: ActionType.UPDATE, changedModel: "site", changedModelId: 1 }),
      });
    });
  });

  describe("deploy", () => {
    function setup() {
      const site = { clients: [], id: 1, interfaceName: "wg0", name: "Site 1" };
      const createdRelease = { id: 7, status: "pending" };
      const db = {
        $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn(db)),
        auditLog: { create: vi.fn().mockResolvedValue({}) },
        release: { create: vi.fn().mockResolvedValue(createdRelease) },
        settings: { findMany: vi.fn().mockResolvedValue([WG_NETWORK]) },
        site: {
          findMany: vi.fn().mockResolvedValue([]),
          findUniqueOrThrow: vi.fn().mockResolvedValue(site),
        },
        sitePresharedKey: { findMany: vi.fn().mockResolvedValue([]) },
      };
      return { caller: createCaller(db), createdRelease, db, site };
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

    test.each([
      ["the release", "release"],
      ["the audit log entry", "auditLog"],
    ] as const)("pushes nothing and fails when %s cannot be written", async (_name, table) => {
      const { caller, db } = setup();
      db[table].create.mockRejectedValueOnce(new Error("db down"));
      const events: AgentStreamEvent[] = [];
      const unsubscribe = subscribeToSite(1, (event) => events.push(event));

      await expect(caller.deploy({ id: 1 })).rejects.toThrow("db down");
      unsubscribe();

      expect(events).toEqual([]);
    });

    test("writes the release and its audit log entry in one transaction", async () => {
      const { caller, db } = setup();
      const inTransaction: string[] = [];
      db.$transaction.mockImplementationOnce(async (fn: (tx: unknown) => unknown) => {
        const tx = {
          auditLog: { create: vi.fn(async () => inTransaction.push("auditLog")) },
          release: {
            create: vi.fn(async () => {
              inTransaction.push("release");
              return { id: 7 };
            }),
          },
        };
        return fn(tx);
      });

      await caller.deploy({ id: 1 });

      expect(inTransaction.toSorted()).toEqual(["auditLog", "release"]);
      expect(db.release.create).not.toHaveBeenCalled();
      expect(db.auditLog.create).not.toHaveBeenCalled();
    });

    test("never shells out to reach the site", async () => {
      const { caller } = setup();

      await caller.deploy({ id: 1 });

      expect(runCommand).not.toHaveBeenCalled();
    });

    describe("with a preshared key", () => {
      const KEYED_CONFIG = "[Interface]\n\n[Peer]\nPublicKey = laptop-key\nPresharedKey = laptop-psk=\n";
      const agent = (version: null | string, applied: null | string = null) => ({
        appliedRelease: applied === null ? null : { data: applied },
        version,
      });

      beforeEach(() => {
        vi.mocked(generateWgServerConfig).mockReturnValue(KEYED_CONFIG);
      });
      afterEach(() => {
        vi.mocked(generateWgServerConfig).mockReturnValue(RENDERED_CONFIG);
      });

      test.each([
        ["older than agent-v0.1.5", agent("agent-v0.1.4"), "Update the agent on Site 1"],
        ["yet to report a version", agent(null), "Wait until the agent on Site 1"],
      ])("refuses to bring a new key to a site whose agent is %s", async (_case, siteAgent, message) => {
        const { caller, db, site } = setup();
        Object.assign(site, { agent: siteAgent });

        await expect(caller.deploy({ id: 1 })).rejects.toMatchObject({
          code: "PRECONDITION_FAILED",
          message: expect.stringContaining(message),
        });
        expect(db.release.create).not.toHaveBeenCalled();
      });

      test.each([
        ["has no agent", null],
        ["has a recent agent", agent("agent-v0.1.5")],
        ["has an old agent but already runs the key", agent("agent-v0.1.4", KEYED_CONFIG)],
        ["has an old agent that was revoked", { ...agent("agent-v0.1.4"), revokedAt: new Date() }],
      ])("deploys to a site that %s", async (_case, siteAgent) => {
        const { caller, db, site } = setup();
        Object.assign(site, { agent: siteAgent });

        await caller.deploy({ id: 1 });

        expect(db.release.create).toHaveBeenCalledWith({ data: expect.objectContaining({ data: KEYED_CONFIG }) });
      });
    });
  });

  describe("get", () => {
    /** `runningRelease` is the newest one that didn't fail or roll back. */
    function setup(latestRelease: { data: string; hash: string } | null, runningRelease = latestRelease) {
      const site = { clients: [], id: 1, interfaceName: "wg0", name: "Site 1" };
      const db = {
        release: {
          findFirst: vi.fn(({ where }: { where: { status?: { notIn: string[] } } }) =>
            Promise.resolve(where.status?.notIn.includes("rolled_back") ? runningRelease : latestRelease),
          ),
        },
        settings: { findMany: vi.fn().mockResolvedValue([WG_NETWORK]) },
        site: {
          findMany: vi.fn().mockResolvedValue([]),
          findUniqueOrThrow: vi.fn().mockResolvedValue(site),
        },
        sitePresharedKey: { findMany: vi.fn().mockResolvedValue([]) },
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

    test.each([
      ["pending", false],
      ["applied", false],
      ["failed", true],
      ["rolled_back", true],
      ["superseded", true],
    ])("an unchanged config whose latest release is %s needs a deploy: %s", async (status, needsDeploy) => {
      const result = await setup({ data: RENDERED_CONFIG, hash: compute_hash(RENDERED_CONFIG), status } as never).get({
        id: 1,
      });

      expect(result.site.configChanged).toBe(false);
      expect(result.site.needsDeploy).toBe(needsDeploy);
    });

    test("compares with the release the site runs, not with one that never took effect", async () => {
      const rolledBack = {
        data: "rolled back config",
        hash: compute_hash("rolled back config"),
        status: "rolled_back",
      };
      const running = { data: "running config", hash: compute_hash("running config"), status: "applied" };
      const caller = setup(rolledBack, running);

      const result = await caller.get({ id: 1 });

      expect(result.deployedConfig).toBe("running config");
    });

    test("a changed config always needs a deploy", async () => {
      const result = await setup({
        data: "old config",
        hash: compute_hash("old config"),
        status: "applied",
      } as never).get({ id: 1 });

      expect(result.site.needsDeploy).toBe(true);
    });
  });

  describe("get: what the site page receives", () => {
    const SITE_SECRET = "site-private-key-marker";
    const CLIENT_SECRET = "client-private-key-marker";
    const OTHER_SECRET = "other-site-private-key-marker";

    function getSite() {
      const laptop = { enabled: true, id: 1, name: "Laptop", privateKey: CLIENT_SECRET, publicKey: PUBLIC_KEY };
      const site = { clients: [laptop], id: 1, interfaceName: "wg0", name: "Hub", privateKey: SITE_SECRET };
      const cabin = { id: 2, name: "Cabin", privateKey: OTHER_SECRET, publicKey: OTHER_PUBLIC_KEY };
      const deployed = `[Peer]\nPublicKey = ${OTHER_PUBLIC_KEY}\n`;
      const db = {
        release: { findFirst: vi.fn().mockResolvedValue({ data: deployed, hash: compute_hash(deployed) }) },
        settings: { findMany: vi.fn().mockResolvedValue([WG_NETWORK]) },
        site: {
          findMany: vi.fn().mockResolvedValue([cabin]),
          findUniqueOrThrow: vi.fn().mockResolvedValue(site),
        },
        sitePresharedKey: { findMany: vi.fn().mockResolvedValue([]) },
        user: { findFirst: vi.fn().mockResolvedValue(null) },
      };
      return createCaller(db).get({ id: 1 });
    }

    test("lists the other sites and the clients, marking which are already in the latest release", async () => {
      const result = await getSite();

      expect(result.peers).toEqual([
        {
          address: "172.16.2.0/24",
          deployed: true,
          enabled: true,
          id: 2,
          kind: "site",
          name: "Cabin",
          publicKey: OTHER_PUBLIC_KEY,
        },
        {
          address: "172.16.1.2",
          deployed: false,
          enabled: true,
          id: 1,
          kind: "client",
          name: "Laptop",
          publicKey: PUBLIC_KEY,
        },
      ]);
    });

    test("includes the site's tunnel network", async () => {
      const result = await getSite();

      expect(result.site.assignedNetwork).toBe("172.16.1.0/24");
    });

    test("never returns a private key of the site, its clients or other sites", async () => {
      const result = await getSite();

      const payload = JSON.stringify(result);
      expect(payload).not.toContain(SITE_SECRET);
      expect(payload).not.toContain(CLIENT_SECRET);
      expect(payload).not.toContain(OTHER_SECRET);
      expect(result.site).not.toHaveProperty("privateKey");
      expect(result.site).not.toHaveProperty("clients");
    });
  });

  test("getAll never returns a site's private key", async () => {
    const db = {
      release: { findMany: vi.fn().mockResolvedValue([]) },
      settings: { findMany: vi.fn().mockResolvedValue([WG_NETWORK]) },
      site: {
        findMany: vi
          .fn()
          .mockResolvedValue([{ agent: null, clients: [], id: 1, name: "Hub", privateKey: PRIVATE_KEY }]),
      },
      sitePresharedKey: { findMany: vi.fn().mockResolvedValue([]) },
      user: { findFirst: vi.fn().mockResolvedValue(null) },
    };

    const sites = await createCaller(db).getAll();

    expect(sites[0]).not.toHaveProperty("privateKey");
    expect(sites[0]).not.toHaveProperty("agent");
    expect(JSON.stringify(sites)).not.toContain(PRIVATE_KEY);
  });

  describe("getAll needsUpdate", () => {
    test("compares each site's rendered config with its latest release", async () => {
      const db = {
        release: {
          findMany: vi.fn().mockResolvedValue([
            { hash: compute_hash("old"), SiteId: 2, status: "applied" },
            { hash: compute_hash(RENDERED_CONFIG), SiteId: 3, status: "applied" },
            { hash: compute_hash(RENDERED_CONFIG), SiteId: 4, status: "failed" },
          ]),
        },
        settings: { findMany: vi.fn().mockResolvedValue([WG_NETWORK]) },
        site: {
          findMany: vi.fn().mockResolvedValue([
            { clients: [], id: 1, name: "Never deployed" },
            { clients: [], id: 2, name: "Stale" },
            { clients: [], id: 3, name: "Current" },
            { clients: [], id: 4, name: "Failed apply" },
          ]),
        },
        sitePresharedKey: { findMany: vi.fn().mockResolvedValue([]) },
        user: { findFirst: vi.fn().mockResolvedValue(null) },
      };

      const sites = await createCaller(db).getAll();

      // Listed by name. A failed apply of an unchanged config still needs a (re)deploy.
      expect(sites.map((site) => [site.name, site.needsUpdate])).toEqual([
        ["Current", false],
        ["Failed apply", true],
        ["Never deployed", true],
        ["Stale", true],
      ]);
      for (const site of sites) {
        expect(site).not.toHaveProperty("rendered");
        expect(site).not.toHaveProperty("clients");
      }
    });

    test("lists sites before the wg_network setting is configured", async () => {
      const db = {
        release: { findMany: vi.fn().mockResolvedValue([]) },
        settings: { findMany: vi.fn().mockResolvedValue([]) },
        site: { findMany: vi.fn().mockResolvedValue([{ clients: [], id: 1, name: "Site 1" }]) },
        sitePresharedKey: { findMany: vi.fn().mockResolvedValue([]) },
        user: { findFirst: vi.fn().mockResolvedValue(null) },
      };

      const sites = await createCaller(db).getAll();

      expect(sites).toEqual([expect.objectContaining({ id: 1, needsUpdate: undefined })]);
    });
  });

  describe("setPresharedKey", () => {
    const AGENT_ENDPOINT = { name: "agent_endpoint", value: "http://172.16.1.1:8888" };

    function setup({
      appliedReleaseId = 9,
      endpoint = AGENT_ENDPOINT,
      version = "agent-v0.1.5",
    }: {
      appliedReleaseId?: null | number;
      endpoint?: typeof AGENT_ENDPOINT;
      version?: string;
    } = {}) {
      const sites = [1, 2, 3].map((id) => ({ agent: { appliedReleaseId, version }, id, name: `Site ${id}` }));
      const db = {
        $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn(db)),
        auditLog: { create: vi.fn().mockResolvedValue({}) },
        settings: { findMany: vi.fn().mockResolvedValue([WG_NETWORK, endpoint]) },
        site: {
          findMany: vi.fn(({ where }: { where?: { id: { in: number[] } } }) =>
            Promise.resolve(where ? sites.filter((site) => where.id.in.includes(site.id)) : sites),
          ),
        },
        sitePresharedKey: { deleteMany: vi.fn(), upsert: vi.fn() },
      };
      return { caller: createCaller(db), db };
    }

    test.each([
      [2, 3],
      [3, 2],
    ])("stores a fresh key in the pair's one row when asked from site %s", async (id, peerId) => {
      const { caller, db } = setup();

      await caller.setPresharedKey({ action: "generate", id, peerId });
      await caller.setPresharedKey({ action: "generate", id, peerId });

      const [first, second] = db.sitePresharedKey.upsert.mock.calls.map(([args]) => args);
      const { presharedKey } = first.create;
      expect(Buffer.from(presharedKey, "base64")).toHaveLength(32);
      expect(first).toEqual({
        create: { presharedKey, siteAId: 2, siteBId: 3 },
        update: { presharedKey },
        where: { siteAId_siteBId: { siteAId: 2, siteBId: 3 } },
      });
      expect(second.create.presharedKey).not.toBe(presharedKey);
      expect(db.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ actionType: ActionType.UPDATE, changedModel: "site", changedModelId: id }),
      });
      expect(JSON.stringify(db.auditLog.create.mock.calls)).not.toContain(presharedKey);
    });

    test("removes the pair's row", async () => {
      const { caller, db } = setup();

      await caller.setPresharedKey({ action: "remove", id: 3, peerId: 1 });

      expect(db.sitePresharedKey.deleteMany).toHaveBeenCalledWith({ where: { siteAId: 1, siteBId: 3 } });
      expect(db.auditLog.create).toHaveBeenCalledTimes(1);
    });

    test.each([
      ["an agent is older than agent-v0.1.5", { version: "agent-v0.1.4" }, 2, "PRECONDITION_FAILED"],
      ["an agent has not applied a release yet", { appliedReleaseId: null }, 2, "PRECONDITION_FAILED"],
      ["both ends are the same site", {}, 1, "BAD_REQUEST"],
      [
        "the hub can't be identified",
        { endpoint: { name: "agent_endpoint", value: "http://wg.example.com:8888" } },
        2,
        "PRECONDITION_FAILED",
      ],
    ])("changes nothing when %s", async (_case, options, peerId, code) => {
      const { caller, db } = setup(options);

      await expect(caller.setPresharedKey({ action: "generate", id: 1, peerId })).rejects.toMatchObject({ code });
      expect(db.$transaction).not.toHaveBeenCalled();
    });
  });
});
