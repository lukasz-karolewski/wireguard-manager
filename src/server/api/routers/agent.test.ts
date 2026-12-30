import fs from "node:fs";
import path from "node:path";
import { TRPCError } from "@trpc/server";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { hashCredential } from "~/server/agent/credential";
import { type AgentStreamEvent, subscribeToSite } from "~/server/agent/events";
import { decodeBootstrapBundle } from "~/server/agent/protocol";
import type { TrpcContext } from "~/server/api/trpc";
import { ActionType } from "~/server/utils/types";
import { agentRouter } from "./agent";

vi.mock("server-only", () => ({}));
vi.mock("~/auth", () => ({ auth: {} }));
vi.mock("~/server/db", () => ({ db: {} }));

const fixturesDir = path.resolve(__dirname, "../../../../protocol/fixtures");
const readFixture = (name: string) => fs.readFileSync(path.join(fixturesDir, name), "utf8");

type FixtureInput = {
  clients: Record<string, unknown>[];
  otherSites: Record<string, unknown>[];
  settings: { name: string; value: string }[];
  site: Record<string, unknown> & { id: number; publicKey: string };
};
const fixture = JSON.parse(readFixture("site-config.input.json")) as FixtureInput;
const fixtureBundle = JSON.parse(readFixture("bootstrap-bundle.json")) as Record<string, unknown> & {
  rollbackTimeoutSeconds: number;
};
/** The fixture bundle's rollback timeout, as configured on the hub's agent. */
const ROLLBACK_TIMEOUT = fixtureBundle.rollbackTimeoutSeconds;

const HUB_KEY = fixture.site.publicKey;
// Real-format WireGuard public key, different from the hub's stored one
const NEW_KEY = "ewGJcV0JRgH3IZ1DBo7gpNETPA0WEuOAzSVaT86iMDE=";
const AGENT_ENDPOINT = { name: "agent_endpoint", value: "http://10.13.1.1:8888" };
const COMMAND_PATTERN = /^wg-agent enroll ([A-Za-z0-9+/]+={0,2})$/;

type Options = {
  agent?: null | Record<string, unknown>;
  settings?: { name: string; value: string }[];
  site?: Record<string, unknown>;
};

/** Mocked Prisma client holding the shared protocol fixture's hub site (id 1), its peer site and client. */
function createDb(options: Options = {}) {
  const site = { ...fixture.site, clients: fixture.clients, interfaceName: "wg0", ...options.site };
  const db = {
    $transaction: vi.fn((fn: (tx: unknown) => unknown) => fn(db)),
    agent: {
      // Like the real column, every agent row has a rollback timeout.
      findUnique: vi
        .fn()
        .mockResolvedValue(options.agent ? { rollbackTimeoutSeconds: ROLLBACK_TIMEOUT, ...options.agent } : null),
      update: vi.fn((args: { data: object }) => Promise.resolve({ ...options.agent, ...args.data })),
      upsert: vi.fn((args: { create: object }) =>
        Promise.resolve({ id: 1, rollbackTimeoutSeconds: ROLLBACK_TIMEOUT, ...options.agent, ...args.create }),
      ),
    },
    auditLog: { create: vi.fn().mockResolvedValue({}) },
    settings: { findMany: vi.fn().mockResolvedValue(options.settings ?? [...fixture.settings, AGENT_ENDPOINT]) },
    site: {
      findMany: vi.fn().mockResolvedValue(fixture.otherSites.map((s) => ({ ...s, interfaceName: "wg0" }))),
      findUnique: vi.fn().mockResolvedValue(site),
      findUniqueOrThrow: vi.fn().mockResolvedValue(site),
      update: vi.fn((args: { data: object }) => Promise.resolve({ ...site, ...args.data })),
    },
    sitePresharedKey: { findMany: vi.fn().mockResolvedValue([]) },
  };
  return db;
}

function createCaller(db: ReturnType<typeof createDb>) {
  const ctx = { db, headers: new Headers(), session: { user: { id: "user-1" } } };
  return agentRouter.createCaller(ctx as unknown as TrpcContext);
}

function bundleFrom(command: string) {
  const match = COMMAND_PATTERN.exec(command);
  expect(match).not.toBeNull();
  return decodeBootstrapBundle(match![1]!);
}

function expectNoWrites(db: ReturnType<typeof createDb>) {
  expect(db.site.update).not.toHaveBeenCalled();
  expect(db.agent.upsert).not.toHaveBeenCalled();
  expect(db.agent.update).not.toHaveBeenCalled();
  expect(db.auditLog.create).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("agent.enroll", () => {
  test("adopting the site's existing key returns a wg-agent enroll command whose bundle matches the protocol fixture", async () => {
    const db = createDb();

    const result = await createCaller(db).enroll({ publicKey: HUB_KEY, siteId: 1 });

    const bundle = bundleFrom(result.command);
    expect(bundle).toEqual({ ...fixtureBundle, credential: bundle.credential });
    expect(bundle.config).toBe(readFixture("site-config.conf"));
    expect(result.rekeyed).toBe(false);
    expect(result.sitesNeedingRedeploy).toEqual([]);
  });

  test("stores only the hash of the issued credential", async () => {
    const db = createDb();

    const { command } = await createCaller(db).enroll({ publicKey: HUB_KEY, siteId: 1 });

    const { credential } = bundleFrom(command);
    const stored = JSON.stringify([db.agent.upsert.mock.calls, db.auditLog.create.mock.calls]);
    expect(stored).toContain(hashCredential(credential));
    expect(stored).not.toContain(credential);
  });

  test("nulls the site's stored private key", async () => {
    const db = createDb({ site: { privateKey: "2MFTeIfiwt1UdMfPpkFPZPayaXnJpEG8EZ2M6GKeaGE=" } });

    await createCaller(db).enroll({ publicKey: HUB_KEY, siteId: 1 });

    expect(db.site.update).toHaveBeenCalledWith({
      data: expect.objectContaining({ privateKey: null, publicKey: HUB_KEY }),
      where: { id: 1 },
    });
  });

  test("re-enrolling clears a previous revocation", async () => {
    const db = createDb({ agent: { revokedAt: new Date(), siteId: 1 } });

    await createCaller(db).enroll({ publicKey: HUB_KEY, siteId: 1 });

    expect(db.agent.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: expect.objectContaining({ revokedAt: null }), where: { siteId: 1 } }),
    );
  });

  test("records an enroll audit log entry", async () => {
    const db = createDb();

    await createCaller(db).enroll({ publicKey: HUB_KEY, siteId: 1 });

    expect(db.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        actionType: ActionType.ENROLL,
        changedModel: "site",
        changedModelId: 1,
        createdById: "user-1",
      }),
    });
  });

  test.each([
    ["empty", ""],
    ["too short", "abc"],
    ["not base64", `${"!".repeat(43)}=`],
    ["shell injection", `";touch /tmp/x;echo "`.padEnd(44, "a")],
  ])("rejects a %s public key without touching the db", async (_name, publicKey) => {
    const db = createDb();

    await expect(createCaller(db).enroll({ publicKey, siteId: 1 })).rejects.toThrow();
    expect(db.settings.findMany).not.toHaveBeenCalled();
    expectNoWrites(db);
  });

  test("is blocked with a clear error while the Agent endpoint is unset", async () => {
    const db = createDb({ settings: fixture.settings });

    const error = await createCaller(db)
      .enroll({ publicKey: HUB_KEY, siteId: 1 })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(TRPCError);
    expect((error as TRPCError).code).toBe("PRECONDITION_FAILED");
    expect((error as TRPCError).message).toMatch(/Agent endpoint/);
    expectNoWrites(db);
  });

  test("rejects a key that differs from the site's stored key unless the re-key is confirmed", async () => {
    const db = createDb();

    const error = await createCaller(db)
      .enroll({ publicKey: NEW_KEY, siteId: 1 })
      .catch((e: unknown) => e);

    expect((error as TRPCError).code).toBe("CONFLICT");
    expectNoWrites(db);
  });

  test("a confirmed re-key stores the new key and lists the other sites that need a redeploy", async () => {
    const db = createDb();

    const result = await createCaller(db).enroll({ confirmRekey: true, publicKey: NEW_KEY, siteId: 1 });

    expect(db.site.update).toHaveBeenCalledWith({
      data: { privateKey: null, publicKey: NEW_KEY },
      where: { id: 1 },
    });
    expect(result.rekeyed).toBe(true);
    expect(result.sitesNeedingRedeploy).toEqual([{ id: 2, name: "cabin" }]);
    expect(bundleFrom(result.command).interfaceName).toBe("wg0");
  });

  test("a site without a stored public key adopts the pasted key without confirmation", async () => {
    const db = createDb({ site: { publicKey: "" } });

    const result = await createCaller(db).enroll({ publicKey: NEW_KEY, siteId: 1 });

    expect(result.rekeyed).toBe(false);
    expect(result.sitesNeedingRedeploy).toEqual([]);
    expect(db.site.update).toHaveBeenCalledWith({ data: { privateKey: null, publicKey: NEW_KEY }, where: { id: 1 } });
  });
});

describe("agent.rotateCredential", () => {
  test("the fresh enroll command carries the agent's configured rollback timeout", async () => {
    const db = createDb({ agent: { credentialHash: "old", revokedAt: null, rollbackTimeoutSeconds: 300, siteId: 1 } });

    const { command } = await createCaller(db).rotateCredential({ siteId: 1 });

    expect(bundleFrom(command).rollbackTimeoutSeconds).toBe(300);
  });

  test("issues a new credential, replaces the stored hash and returns a fresh enroll command", async () => {
    const db = createDb({ agent: { credentialHash: "old", revokedAt: null, siteId: 1 } });

    const { command } = await createCaller(db).rotateCredential({ siteId: 1 });

    const { credential } = bundleFrom(command);
    expect(db.agent.update).toHaveBeenCalledWith({
      data: { credentialHash: hashCredential(credential), revokedAt: null },
      where: { siteId: 1 },
    });
    expect(db.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ actionType: ActionType.ROTATE_CREDENTIAL, changedModelId: 1 }),
    });
    expect(JSON.stringify(db.auditLog.create.mock.calls)).not.toContain(credential);
  });

  test("fails for a site with no enrolled agent", async () => {
    const db = createDb({ agent: null });

    await expect(createCaller(db).rotateCredential({ siteId: 1 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expectNoWrites(db);
  });

  test("is blocked while the Agent endpoint is unset", async () => {
    const db = createDb({ agent: { siteId: 1 }, settings: fixture.settings });

    await expect(createCaller(db).rotateCredential({ siteId: 1 })).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    expectNoWrites(db);
  });
});

describe("agent.setRollbackTimeout", () => {
  test("stores the new timeout for the site's agent and records it in the audit log", async () => {
    const db = createDb({ agent: { revokedAt: null, rollbackTimeoutSeconds: 90, siteId: 1 } });

    const result = await createCaller(db).setRollbackTimeout({ rollbackTimeoutSeconds: 180, siteId: 1 });

    expect(result).toEqual({ rollbackTimeoutSeconds: 180 });
    expect(db.agent.update).toHaveBeenCalledWith({ data: { rollbackTimeoutSeconds: 180 }, where: { siteId: 1 } });
    expect(db.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ actionType: ActionType.UPDATE, changedModel: "site", changedModelId: 1 }),
    });
  });

  test.each([0, 5, 3601, 1.5])("rejects %s seconds without touching the db", async (rollbackTimeoutSeconds) => {
    const db = createDb({ agent: { siteId: 1 } });

    await expect(createCaller(db).setRollbackTimeout({ rollbackTimeoutSeconds, siteId: 1 })).rejects.toThrow();
    expectNoWrites(db);
  });

  test("fails for a site with no enrolled agent", async () => {
    const db = createDb({ agent: null });

    await expect(createCaller(db).setRollbackTimeout({ rollbackTimeoutSeconds: 120, siteId: 1 })).rejects.toMatchObject(
      { code: "NOT_FOUND" },
    );
    expectNoWrites(db);
  });
});

describe("agent.revoke", () => {
  test("marks the agent revoked and offline and records an audit log entry", async () => {
    const db = createDb({ agent: { connected: true, revokedAt: null, siteId: 1 } });

    await createCaller(db).revoke({ siteId: 1 });

    expect(db.agent.update).toHaveBeenCalledWith({
      data: { connected: false, revokedAt: expect.any(Date) },
      where: { siteId: 1 },
    });
    expect(db.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ actionType: ActionType.REVOKE, changedModel: "site", changedModelId: 1 }),
    });
  });

  test("fails for a site with no enrolled agent", async () => {
    const db = createDb({ agent: null });

    await expect(createCaller(db).revoke({ siteId: 1 })).rejects.toMatchObject({ code: "NOT_FOUND" });
    expectNoWrites(db);
  });
});

describe("agent.getEnrollment", () => {
  test("returns null for a site without an agent", async () => {
    const db = createDb({ agent: null });

    expect(await createCaller(db).getEnrollment({ siteId: 1 })).toBeNull();
  });

  test("returns enrollment and revocation times without the credential hash", async () => {
    const enrolledAt = new Date("2026-01-01T00:00:00Z");
    const db = createDb({ agent: { credentialHash: "secret-hash", enrolledAt, revokedAt: null, siteId: 1 } });

    const enrollment = await createCaller(db).getEnrollment({ siteId: 1 });

    expect(enrollment).toEqual({ enrolledAt, revokedAt: null });
  });
});

describe("getStatus", () => {
  const CABIN_KEY = "CabinPubKeyAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
  const LAPTOP_KEY = "LaptopPubKeyAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
  const UNKNOWN_KEY = "UnknownPubKeyAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";
  const lastSeenAt = new Date("2026-12-11T11:59:00Z");

  const reportedAgent = {
    appliedHash: "a".repeat(64),
    appliedReleaseId: 41,
    autoUpdate: true,
    connected: true,
    credentialHash: hashCredential("wga_secret"),
    driftDetected: true,
    enrolledAt: new Date("2026-12-01T00:00:00Z"),
    id: 1,
    lastApplyAt: new Date("2026-12-11T11:00:00Z"),
    lastApplyError: "wg-quick: line 7: bad endpoint",
    lastApplyStatus: "rolled_back",
    lastSeenAt,
    peerStatus: [
      {
        endpoint: "203.0.113.7:51820",
        latestHandshake: 1_765_454_340,
        publicKey: CABIN_KEY,
        rxBytes: 2048,
        txBytes: 1024,
      },
      { endpoint: null, latestHandshake: 0, publicKey: LAPTOP_KEY, rxBytes: 0, txBytes: 0 },
      { endpoint: null, latestHandshake: 0, publicKey: UNKNOWN_KEY, rxBytes: 0, txBytes: 0 },
    ],
    revokedAt: null,
    rollbackTimeoutSeconds: 240,
    siteId: 1,
    version: "0.1.0",
  };

  function statusDb(agent: null | Record<string, unknown>) {
    const db = createDb();
    // Mirror Prisma `select`: only hand back the fields the query asked for.
    db.agent.findUnique = vi.fn((args: { select?: Record<string, boolean> }) => {
      if (!agent) return Promise.resolve(null);
      if (!args.select) return Promise.resolve(agent);
      return Promise.resolve(Object.fromEntries(Object.keys(args.select).map((key) => [key, agent[key]])));
    });
    return Object.assign(db, {
      client: { findMany: vi.fn().mockResolvedValue([{ name: "Laptop", publicKey: LAPTOP_KEY }]) },
      site: { ...db.site, findMany: vi.fn().mockResolvedValue([{ name: "Cabin", publicKey: CABIN_KEY }]) },
    });
  }

  test("is null for a site whose agent never enrolled", async () => {
    const caller = createCaller(statusDb(null));

    await expect(caller.getStatus({ siteId: 1 })).resolves.toBeNull();
  });

  test("reports liveness, version, last apply outcome and drift without the credential hash", async () => {
    const caller = createCaller(statusDb(reportedAgent));

    const status = await caller.getStatus({ siteId: 1 });

    expect(status).toMatchObject({
      appliedReleaseId: 41,
      autoUpdate: true,
      drift: true,
      enrolledAt: new Date("2026-12-01T00:00:00Z"),
      lastApply: {
        at: new Date("2026-12-11T11:00:00Z"),
        error: "wg-quick: line 7: bad endpoint",
        status: "rolled_back",
      },
      lastSeenAt,
      online: true,
      revokedAt: null,
      rollbackTimeoutSeconds: 240,
      version: "0.1.0",
    });
    expect(JSON.stringify(status)).not.toContain("credentialHash");
    expect(JSON.stringify(status)).not.toContain(reportedAgent.credentialHash);
  });

  test("names each reported peer after the site or client owning its key", async () => {
    const caller = createCaller(statusDb(reportedAgent));

    const status = await caller.getStatus({ siteId: 1 });

    expect(status?.peers).toEqual([
      {
        active: false,
        endpoint: "203.0.113.7:51820",
        latestHandshake: new Date("2025-12-11T11:59:00Z"),
        name: "Cabin",
        publicKey: CABIN_KEY,
        rxBytes: 2048,
        txBytes: 1024,
      },
      {
        active: false,
        endpoint: null,
        latestHandshake: null,
        name: "Laptop",
        publicKey: LAPTOP_KEY,
        rxBytes: 0,
        txBytes: 0,
      },
      {
        active: false,
        endpoint: null,
        latestHandshake: null,
        name: null,
        publicKey: UNKNOWN_KEY,
        rxBytes: 0,
        txBytes: 0,
      },
    ]);
  });

  test.each([
    ["an online agent saw a handshake under 4 minutes ago", 239, {}, true],
    ["the handshake is over 4 minutes old", 241, {}, false],
    ["the agent is offline", 10, { connected: false }, false],
    ["the agent is revoked", 10, { revokedAt: new Date("2026-12-10T00:00:00Z") }, false],
  ])("marks a peer active only while it is in use: %s", async (_case, secondsAgo, overrides, active) => {
    const now = new Date("2026-12-11T12:00:00Z");
    vi.useFakeTimers({ now, toFake: ["Date"] });
    const peer = { ...reportedAgent.peerStatus[0], latestHandshake: now.getTime() / 1000 - secondsAgo };
    const caller = createCaller(statusDb({ ...reportedAgent, ...overrides, peerStatus: [peer] }));

    const status = await caller.getStatus({ siteId: 1 });
    vi.useRealTimers();

    expect(status?.peers[0]?.active).toBe(active);
  });

  test("has no apply outcome or peers before the agent first reports", async () => {
    const caller = createCaller(
      statusDb({ ...reportedAgent, connected: false, lastApplyStatus: null, lastSeenAt: null, peerStatus: null }),
    );

    await expect(caller.getStatus({ siteId: 1 })).resolves.toMatchObject({
      lastApply: null,
      lastSeenAt: null,
      online: false,
      peers: [],
    });
  });

  test("an online flag is never reported for a revoked agent", async () => {
    const caller = createCaller(statusDb({ ...reportedAgent, revokedAt: new Date("2026-12-10T00:00:00Z") }));

    await expect(caller.getStatus({ siteId: 1 })).resolves.toMatchObject({ online: false });
  });
});

describe("getReleases", () => {
  const releases = [
    {
      appliedAt: null,
      createdAt: new Date("2026-12-11T11:00:00Z"),
      createdBy: { name: "Alice" },
      error: "wg-quick: line 7: bad endpoint",
      hash: "b".repeat(64),
      id: 42,
      status: "rolled_back",
    },
    {
      appliedAt: new Date("2026-12-10T10:01:00Z"),
      createdAt: new Date("2026-12-10T10:00:00Z"),
      createdBy: { name: "Bob" },
      error: null,
      hash: "a".repeat(64),
      id: 41,
      status: "applied",
    },
  ];

  function releasesDb() {
    const db = createDb();
    return Object.assign(db, { release: { findMany: vi.fn().mockResolvedValue(releases) } });
  }

  test("lists a site's releases newest first with their apply outcome and who created them", async () => {
    const db = releasesDb();
    const caller = createCaller(db);

    await expect(caller.getReleases({ siteId: 1 })).resolves.toEqual([
      {
        appliedAt: null,
        createdAt: new Date("2026-12-11T11:00:00Z"),
        createdBy: "Alice",
        error: "wg-quick: line 7: bad endpoint",
        hash: "b".repeat(64),
        id: 42,
        status: "rolled_back",
      },
      {
        appliedAt: new Date("2026-12-10T10:01:00Z"),
        createdAt: new Date("2026-12-10T10:00:00Z"),
        createdBy: "Bob",
        error: null,
        hash: "a".repeat(64),
        id: 41,
        status: "applied",
      },
    ]);
    expect(db.release.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ orderBy: { id: "desc" }, take: 20, where: { SiteId: 1 } }),
    );
  });
});

/** Collects the stream events addressed to a site while `action` runs. */
async function streamEventsDuring(siteId: number, action: () => Promise<unknown>) {
  const events: AgentStreamEvent[] = [];
  const unsubscribe = subscribeToSite(siteId, (event) => events.push(event));
  try {
    await action().catch(() => {});
  } finally {
    unsubscribe();
  }
  return events;
}

describe("setAutoUpdate", () => {
  test("stores the setting, records it and pushes it to the agent", async () => {
    const db = createDb({ agent: { autoUpdate: false, siteId: 1 } });

    const events = await streamEventsDuring(1, () => createCaller(db).setAutoUpdate({ autoUpdate: true, siteId: 1 }));

    expect(events).toEqual([{ settings: { autoUpdate: true }, type: "settings" }]);
    expect(db.agent.update).toHaveBeenCalledWith({ data: { autoUpdate: true }, where: { siteId: 1 } });
    expect(db.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ actionType: ActionType.UPDATE, changedModel: "site", changedModelId: 1 }),
    });
  });

  test("fails for a site with no enrolled agent", async () => {
    const db = createDb({ agent: null });

    await expect(createCaller(db).setAutoUpdate({ autoUpdate: true, siteId: 1 })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expectNoWrites(db);
  });
});

describe("requestUpdate", () => {
  const updatable = { connected: true, revokedAt: null, siteId: 1, version: "agent-v0.1.3" };

  test("asks the site's agent to update and records it", async () => {
    const db = createDb({ agent: updatable });

    const events = await streamEventsDuring(1, () => createCaller(db).requestUpdate({ siteId: 1 }));

    expect(events).toEqual([{ type: "update" }]);
    expect(db.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ actionType: ActionType.UPDATE_AGENT, changedModel: "site", changedModelId: 1 }),
    });
  });

  test("fails while the agent is offline", async () => {
    await expect(createCaller(createDb({ agent: updatable })).requestUpdate({ siteId: 1 })).rejects.toThrow(/offline/);
  });

  test("fails for an agent that is too old to update itself", async () => {
    const caller = createCaller(createDb({ agent: { ...updatable, version: "agent-v0.1.2" } }));

    const events = await streamEventsDuring(1, () =>
      expect(caller.requestUpdate({ siteId: 1 })).rejects.toThrow(/installer/),
    );

    expect(events).toEqual([]);
  });

  test("fails for a site without an agent", async () => {
    await expect(createCaller(createDb()).requestUpdate({ siteId: 1 })).rejects.toThrow(/no enrolled agent/);
  });
});

describe("closing a site's open agent streams", () => {
  test("revoke closes the site's streams so the revoked credential keeps no live connection", async () => {
    const db = createDb({ agent: { connected: true, revokedAt: null, siteId: 1 } });

    const events = await streamEventsDuring(1, () => createCaller(db).revoke({ siteId: 1 }));

    expect(events).toEqual([{ type: "close" }]);
  });

  test("rotateCredential closes the site's streams so the old credential keeps no live connection", async () => {
    const db = createDb({ agent: { credentialHash: "old", revokedAt: null, siteId: 1 } });

    const events = await streamEventsDuring(1, () => createCaller(db).rotateCredential({ siteId: 1 }));

    expect(events).toEqual([{ type: "close" }]);
  });

  test("re-enrolling closes the site's streams opened with the previous credential", async () => {
    const db = createDb({ agent: { credentialHash: "old", revokedAt: null, siteId: 1 } });

    const events = await streamEventsDuring(1, () => createCaller(db).enroll({ publicKey: HUB_KEY, siteId: 1 }));

    expect(events).toEqual([{ type: "close" }]);
  });

  test("leaves other sites' streams open", async () => {
    const db = createDb({ agent: { connected: true, revokedAt: null, siteId: 1 } });

    const events = await streamEventsDuring(2, () => createCaller(db).revoke({ siteId: 1 }));

    expect(events).toEqual([]);
  });

  test("closes nothing when the mutation fails", async () => {
    const db = createDb({ agent: null });

    const events = await streamEventsDuring(1, () => createCaller(db).revoke({ siteId: 1 }));

    expect(events).toEqual([]);
  });
});
