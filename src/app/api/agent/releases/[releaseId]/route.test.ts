import { beforeEach, describe, expect, test, vi } from "vitest";
import { errorResponseSchema } from "~/server/agent/protocol";
import type { FakeAgentWorld } from "~/server/agent/testing/fake-db";
import { readFixture, readJsonFixture } from "~/server/agent/testing/fixtures";
import {
  agentRequest,
  CABIN_CREDENTIAL,
  CABIN_RELEASE_ID,
  CABIN_TUNNEL_IP,
  HUB_CREDENTIAL,
  HUB_RELEASE_ID,
  HUB_TUNNEL_IP,
  seedAgentWorld,
} from "~/server/agent/testing/seed";
import { GET } from "./route";

const agentEnv = vi.hoisted(() => ({ AGENT_SOURCE_IP_CHECK: "on" as "on" | "off" }));
vi.mock("~/env", () => ({ env: agentEnv }));
const world = vi.hoisted(() => ({}) as FakeAgentWorld);
vi.mock("server-only", () => ({}));
vi.mock("~/server/db", async () => ({ db: (await import("~/server/agent/testing/fake-db")).createFakeDb(world) }));

const fetchRelease = (releaseId: string | number, init: Parameters<typeof agentRequest>[1]) =>
  GET(agentRequest(`/api/agent/releases/${releaseId}`, init), {
    params: Promise.resolve({ releaseId: String(releaseId) }),
  });

async function expectError(response: Response, status: number) {
  expect(response.status).toBe(status);
  expect(errorResponseSchema.safeParse(await response.json()).success).toBe(true);
}

beforeEach(() => {
  agentEnv.AGENT_SOURCE_IP_CHECK = "on";
  Object.assign(world, seedAgentWorld());
});

describe("GET /api/agent/releases/:releaseId", () => {
  test("serves the authenticated site's release exactly as the protocol fixture", async () => {
    const response = await fetchRelease(HUB_RELEASE_ID, { credential: HUB_CREDENTIAL, ip: HUB_TUNNEL_IP });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual(readJsonFixture("release.response.json"));
  });

  test("returns 404 for another site's release, same as for a missing one", async () => {
    await expectError(await fetchRelease(CABIN_RELEASE_ID, { credential: HUB_CREDENTIAL, ip: HUB_TUNNEL_IP }), 404);
    await expectError(await fetchRelease(9999, { credential: HUB_CREDENTIAL, ip: HUB_TUNNEL_IP }), 404);
  });

  test("refuses a legacy release holding a private key with a 4xx, so the agent fails it instead of retrying", async () => {
    world.releases.push({
      appliedAt: null,
      data: readFixture("site-config.injected.conf"),
      hash: "d".repeat(64),
      id: 45,
      SiteId: 1,
      status: "pending",
    });

    const response = await fetchRelease(45, { credential: HUB_CREDENTIAL, ip: HUB_TUNNEL_IP });

    await expectError(response, 410);
  });

  test("returns 400 when the release id is not a positive integer", async () => {
    for (const releaseId of ["abc", "0", "-1", "1.5"]) {
      await expectError(await fetchRelease(releaseId, { credential: HUB_CREDENTIAL, ip: HUB_TUNNEL_IP }), 400);
    }
  });

  describe("authentication", () => {
    test("rejects a missing or malformed Authorization header with 401", async () => {
      await expectError(await fetchRelease(HUB_RELEASE_ID, { ip: HUB_TUNNEL_IP }), 401);
      await expectError(
        await fetchRelease(HUB_RELEASE_ID, { headers: { authorization: HUB_CREDENTIAL }, ip: HUB_TUNNEL_IP }),
        401,
      );
    });

    test("rejects an unknown credential with 401", async () => {
      await expectError(await fetchRelease(HUB_RELEASE_ID, { credential: "wga_unknown", ip: HUB_TUNNEL_IP }), 401);
    });

    test("rejects a revoked agent with 401", async () => {
      world.agents[0]!.revokedAt = new Date();
      await expectError(await fetchRelease(HUB_RELEASE_ID, { credential: HUB_CREDENTIAL, ip: HUB_TUNNEL_IP }), 401);
    });

    test("rejects a valid credential from another site's tunnel address with 403", async () => {
      await expectError(await fetchRelease(HUB_RELEASE_ID, { credential: HUB_CREDENTIAL, ip: CABIN_TUNNEL_IP }), 403);
      await expectError(await fetchRelease(HUB_RELEASE_ID, { credential: HUB_CREDENTIAL, ip: "203.0.113.9" }), 403);
      await expectError(await fetchRelease(HUB_RELEASE_ID, { credential: HUB_CREDENTIAL }), 403);
    });

    test("accepts loopback and IPv4-mapped IPv6 source addresses", async () => {
      for (const ip of ["127.0.0.1", "::1", "::ffff:127.0.0.1", `::ffff:${HUB_TUNNEL_IP}`]) {
        const response = await fetchRelease(HUB_RELEASE_ID, { credential: HUB_CREDENTIAL, ip });
        expect(response.status, ip).toBe(200);
      }
    });

    test("judges the source by the last x-forwarded-for hop", async () => {
      const spoofedFirstHop = `${HUB_TUNNEL_IP}, 203.0.113.9`;
      await expectError(await fetchRelease(HUB_RELEASE_ID, { credential: HUB_CREDENTIAL, ip: spoofedFirstHop }), 403);
    });

    test("skips the source-IP check when AGENT_SOURCE_IP_CHECK is off", async () => {
      agentEnv.AGENT_SOURCE_IP_CHECK = "off";
      const response = await fetchRelease(HUB_RELEASE_ID, { credential: HUB_CREDENTIAL, ip: "172.17.0.1" });
      expect(response.status).toBe(200);
    });

    test("authenticates each site by its own credential", async () => {
      const response = await fetchRelease(CABIN_RELEASE_ID, { credential: CABIN_CREDENTIAL, ip: CABIN_TUNNEL_IP });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ releaseId: CABIN_RELEASE_ID });
    });
  });
});
