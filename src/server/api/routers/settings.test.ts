import { describe, expect, test, vi } from "vitest";
import type { TrpcContext } from "~/server/api/trpc";

import { settingsRouter } from "./settings";

vi.mock("server-only", () => ({}));
vi.mock("~/auth", () => ({ auth: {} }));
vi.mock("~/server/db", () => ({ db: {} }));

function createCaller(db: Record<string, unknown>) {
  const ctx = { db, headers: new Headers(), session: { user: { id: "user-1" } } };
  return settingsRouter.createCaller(ctx as unknown as TrpcContext);
}

describe("settingsRouter agent endpoint", () => {
  test("getAllSettings exposes the agent endpoint, or undefined when unset", async () => {
    const withEndpoint = createCaller({
      settings: {
        findMany: vi.fn().mockResolvedValue([
          { name: "wg_network", value: "172.16.0.0/16" },
          { name: "agent_endpoint", value: "http://172.16.1.1:8888" },
        ]),
      },
    });
    const withoutEndpoint = createCaller({ settings: { findMany: vi.fn().mockResolvedValue([]) } });

    expect(await withEndpoint.getAllSettings()).toEqual({
      agent_endpoint: "http://172.16.1.1:8888",
      wg_network: "172.16.0.0/16",
    });
    expect((await withoutEndpoint.getAllSettings()).agent_endpoint).toBeUndefined();
  });

  test("set_agent_endpoint stores a plain-http tunnel URL without a trailing slash", async () => {
    const upsert = vi.fn().mockResolvedValue({});
    const caller = createCaller({ settings: { upsert } });

    await caller.set_agent_endpoint({ value: "http://172.16.1.1:8888/" });

    expect(upsert).toHaveBeenCalledWith({
      create: { name: "agent_endpoint", value: "http://172.16.1.1:8888" },
      update: { value: "http://172.16.1.1:8888" },
      where: { name: "agent_endpoint" },
    });
  });

  test.each([
    ["not a URL", "172.16.1.1:8888"],
    ["non-http scheme", "ftp://172.16.1.1:8888"],
    ["URL with a path", "http://172.16.1.1:8888/api"],
    ["URL with credentials", "http://user:pass@172.16.1.1:8888"],
    ["empty", ""],
  ])("set_agent_endpoint rejects %s", async (_name, value) => {
    const upsert = vi.fn();
    const caller = createCaller({ settings: { upsert } });

    await expect(caller.set_agent_endpoint({ value })).rejects.toThrow();
    expect(upsert).not.toHaveBeenCalled();
  });
});
