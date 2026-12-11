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
const fixtureBundle = JSON.parse(readFixture("bootstrap-bundle.json")) as Record<string, unknown>;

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
      findUnique: vi.fn().mockResolvedValue(options.agent ?? null),
      update: vi.fn((args: { data: object }) => Promise.resolve({ ...options.agent, ...args.data })),
      upsert: vi.fn((args: { create: object }) => Promise.resolve({ id: 1, ...args.create })),
    },
    auditLog: { create: vi.fn().mockResolvedValue({}) },
    settings: { findMany: vi.fn().mockResolvedValue(options.settings ?? [...fixture.settings, AGENT_ENDPOINT]) },
    site: {
      findMany: vi.fn().mockResolvedValue(fixture.otherSites.map((s) => ({ ...s, interfaceName: "wg0" }))),
      findUniqueOrThrow: vi.fn().mockResolvedValue(site),
      update: vi.fn((args: { data: object }) => Promise.resolve({ ...site, ...args.data })),
    },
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
