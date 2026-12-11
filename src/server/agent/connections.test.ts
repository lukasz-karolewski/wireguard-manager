import { describe, expect, test, vi } from "vitest";
import { resetAgentConnections } from "./connections";
import { createFakeDb, type FakeAgentWorld } from "./testing/fake-db";
import { seedAgentWorld } from "./testing/seed";

/** The in-memory db stands in for the Prisma client's `agent` delegate. */
const fakeDb = (world: FakeAgentWorld) => createFakeDb(world) as unknown as Parameters<typeof resetAgentConnections>[0];

describe("resetAgentConnections", () => {
  test("marks every agent offline, since no stream survives a master restart", async () => {
    const world: FakeAgentWorld = seedAgentWorld();
    world.agents[0]!.connected = true;
    world.agents[1]!.connected = true;

    const reset = await resetAgentConnections(fakeDb(world));

    expect(reset).toBe(2);
    expect(world.agents.map((agent) => agent.connected)).toEqual([false, false]);
  });

  test("leaves offline agents untouched", async () => {
    const world = seedAgentWorld();
    const lastSeenAt = new Date("2026-12-01T00:00:00Z");
    world.agents[0]!.lastSeenAt = lastSeenAt as never;

    expect(await resetAgentConnections(fakeDb(world))).toBe(0);
    expect(world.agents[0]).toMatchObject({ connected: false, lastSeenAt });
  });
});

describe("instrumentation register", () => {
  test("resets agent connections when the Node.js server starts, not in the edge runtime", async () => {
    const reset = vi.fn().mockResolvedValue(0);
    vi.doMock("~/server/agent/connections", () => ({ resetAgentConnections: reset }));
    vi.doMock("~/server/db", () => ({ db: { marker: "db" } }));
    const { register } = await import("~/instrumentation");

    vi.stubEnv("NEXT_RUNTIME", "edge");
    await register();
    expect(reset).not.toHaveBeenCalled();

    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    await register();
    expect(reset).toHaveBeenCalledWith({ marker: "db" });

    vi.unstubAllEnvs();
    vi.doUnmock("~/server/agent/connections");
    vi.doUnmock("~/server/db");
  });
});
