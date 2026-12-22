import { beforeEach, describe, expect, test, vi } from "vitest";
import type { TrpcContext } from "~/server/api/trpc";

import { wgGenkey, wgPubkey } from "~/server/utils/execShellCommand";
import { clientRouter } from "./client";

vi.mock("server-only", () => ({}));
vi.mock("~/auth", () => ({ auth: {} }));
vi.mock("~/server/db", () => ({ db: {} }));
vi.mock("~/server/utils/execShellCommand", () => ({
  runCommand: vi.fn(),
  wgGenkey: vi.fn(),
  wgPubkey: vi.fn(),
}));

const PRIVATE_KEY = "2MFTeIfiwt1UdMfPpkFPZPayaXnJpEG8EZ2M6GKeaGE=";
const PUBLIC_KEY = "ewGJcV0JRgH3IZ1DBo7gpNETPA0WEuOAzSVaT86iMDE=";
const MALICIOUS_KEYS = [
  `";touch /tmp/x;echo "`.padEnd(44, "a"),
  "$(touch /tmp/x)".padEnd(44, "a"),
  "`id`".padEnd(44, "a"),
  `${PRIVATE_KEY}\n`.concat("x"),
];

function createCaller(db: Record<string, unknown>) {
  const ctx = { db, headers: new Headers(), session: { user: { id: "user-1" } } };
  return clientRouter.createCaller(ctx as unknown as TrpcContext);
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("clientRouter owner selection", () => {
  test.each([
    { expectedOwner: "user-1", ownerId: "" },
    { expectedOwner: "user-2", ownerId: "user-2" },
  ])("create assigns $expectedOwner for ownerId '$ownerId'", async ({ expectedOwner, ownerId }) => {
    vi.mocked(wgPubkey).mockResolvedValue(PUBLIC_KEY);
    const tx = {
      auditLog: { create: vi.fn().mockResolvedValue({}) },
      client: { create: vi.fn().mockResolvedValue({ id: 1 }) },
    };
    const db = { $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)) };

    await createCaller(db).create({ name: "c", ownerId, private_key: PRIVATE_KEY, siteIds: [] });

    expect(tx.client.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ createdById: "user-1", ownerId: expectedOwner }),
    });
  });
});

describe("clientRouter key validation", () => {
  test.each(MALICIOUS_KEYS)("create rejects malicious private_key %j", async (key) => {
    const db = { $transaction: vi.fn() };

    await expect(createCaller(db).create({ name: "c", private_key: key })).rejects.toThrow();

    expect(wgPubkey).not.toHaveBeenCalled();
    expect(wgGenkey).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  test.each(MALICIOUS_KEYS)("update rejects malicious private_key %j", async (key) => {
    const db = { $transaction: vi.fn() };

    await expect(createCaller(db).update({ id: 1, private_key: key })).rejects.toThrow();

    expect(wgPubkey).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  test("create derives the public key from a valid private key", async () => {
    vi.mocked(wgPubkey).mockResolvedValue(PUBLIC_KEY);
    const tx = {
      auditLog: { create: vi.fn().mockResolvedValue({}) },
      client: { create: vi.fn().mockResolvedValue({ id: 1 }) },
    };
    const db = {
      $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
      site: { findMany: vi.fn().mockResolvedValue([]) },
    };

    await createCaller(db).create({ name: "c", private_key: PRIVATE_KEY });

    expect(wgPubkey).toHaveBeenCalledWith(PRIVATE_KEY);
    expect(wgGenkey).not.toHaveBeenCalled();
    expect(tx.client.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ privateKey: PRIVATE_KEY, publicKey: PUBLIC_KEY }),
    });
  });

  test("create generates a key when none is supplied", async () => {
    vi.mocked(wgGenkey).mockResolvedValue(PRIVATE_KEY);
    vi.mocked(wgPubkey).mockResolvedValue(PUBLIC_KEY);
    const tx = {
      auditLog: { create: vi.fn().mockResolvedValue({}) },
      client: { create: vi.fn().mockResolvedValue({ id: 1 }) },
    };
    const db = {
      $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
      site: { findMany: vi.fn().mockResolvedValue([]) },
    };

    await createCaller(db).create({ name: "c" });

    expect(wgGenkey).toHaveBeenCalledTimes(1);
    expect(wgPubkey).toHaveBeenCalledWith(PRIVATE_KEY);
  });
});

describe("clientRouter get", () => {
  function setup() {
    const site = { DNS: null, endpointAddress: "a.example.com", id: 1, localAddresses: "", piholeDNS: null };
    const client = {
      enabled: true,
      id: 4,
      privateKey: PRIVATE_KEY,
      sites: [
        { ...site, name: "Enrolled", publicKey: PUBLIC_KEY },
        { ...site, id: 2, name: "Not enrolled", publicKey: null },
      ],
    };
    const db = {
      client: { findFirstOrThrow: vi.fn().mockResolvedValue(client) },
      settings: { findMany: vi.fn().mockResolvedValue([{ name: "wg_network", value: "172.16.0.0/16" }]) },
      user: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    return { caller: createCaller(db), db };
  }

  test("returns no configs for a site without a public key", async () => {
    const { caller } = setup();

    const { configs } = await caller.get({ id: 4 });

    expect(configs.map(({ site }) => site.id)).toEqual([1]);
  });

  test("asks the database to omit site private keys and select only name and email of people", async () => {
    const { caller, db } = setup();

    await caller.get({ id: 4 });

    const person = { select: { email: true, name: true } };
    expect(db.client.findFirstOrThrow).toHaveBeenCalledWith(
      expect.objectContaining({
        include: { createdBy: person, owner: person, sites: { omit: { privateKey: true } } },
      }),
    );
  });
});
