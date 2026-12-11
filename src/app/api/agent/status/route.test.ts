import { beforeEach, describe, expect, test, vi } from "vitest";
import { errorResponseSchema, type StatusRequest } from "~/server/agent/protocol";
import type { FakeAgentWorld } from "~/server/agent/testing/fake-db";
import { readJsonFixture } from "~/server/agent/testing/fixtures";
import {
  agentRequest,
  CABIN_CREDENTIAL,
  CABIN_RELEASE_ID,
  CABIN_TUNNEL_IP,
  HUB_CREDENTIAL,
  HUB_PREVIOUS_RELEASE_ID,
  HUB_RELEASE_ID,
  HUB_TUNNEL_IP,
  seedAgentWorld,
} from "~/server/agent/testing/seed";
import { POST } from "./route";

const agentEnv = vi.hoisted(() => ({ AGENT_SOURCE_IP_CHECK: "on" as "on" | "off" }));
vi.mock("~/env", () => ({ env: agentEnv }));
const world = vi.hoisted(() => ({}) as FakeAgentWorld);
vi.mock("server-only", () => ({}));
vi.mock("~/server/db", async () => ({ db: (await import("~/server/agent/testing/fake-db")).createFakeDb(world) }));

const NOW = new Date("2026-12-11T12:00:00Z");
const status = (name: "applied" | "failed" | "rolled-back" | "never-applied") =>
  readJsonFixture<StatusRequest>(`status.request.${name}.json`);

const postStatus = (body: unknown, { credential = HUB_CREDENTIAL, ip = HUB_TUNNEL_IP } = {}) =>
  POST(
    agentRequest("/api/agent/status", {
      body: typeof body === "string" ? body : JSON.stringify(body),
      credential,
      headers: { "content-type": "application/json" },
      ip,
      method: "POST",
    }),
  );

const hubAgent = () => world.agents.find((agent) => agent.siteId === 1)!;
const releaseById = (id: number) => world.releases.find((release) => release.id === id)!;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  agentEnv.AGENT_SOURCE_IP_CHECK = "on";
  Object.assign(world, seedAgentWorld());
});

describe("POST /api/agent/status", () => {
  test("an applied report records the agent state and marks the release applied", async () => {
    const report = status("applied");
    const response = await postStatus(report);

    expect(response.status).toBe(204);
    expect(await response.text()).toBe("");
    expect(hubAgent()).toMatchObject({
      appliedHash: report.appliedHash,
      appliedReleaseId: HUB_RELEASE_ID,
      driftDetected: false,
      lastApplyAt: NOW,
      lastApplyError: null,
      lastApplyStatus: "applied",
      lastSeenAt: NOW,
      peerStatus: report.peers,
      version: "0.1.0",
    });
    expect(releaseById(HUB_RELEASE_ID)).toMatchObject({ appliedAt: NOW, status: "applied" });
  });

  test("applying a release supersedes the site's older pending releases, not newer ones or other sites'", async () => {
    const pending = (id: number, SiteId: number) => ({
      appliedAt: null,
      data: "[Interface]\n",
      hash: "c".repeat(64),
      id,
      SiteId,
      status: "pending",
    });
    world.releases.push(pending(40, 1), pending(44, 1), pending(39, 2));

    expect((await postStatus(status("applied"))).status).toBe(204);

    expect(releaseById(40)).toMatchObject({ status: "superseded" });
    expect(releaseById(HUB_PREVIOUS_RELEASE_ID)).toMatchObject({ status: "applied" });
    expect(releaseById(44)).toMatchObject({ status: "pending" });
    expect(releaseById(39)).toMatchObject({ status: "pending" });
  });

  test("a failed report supersedes nothing", async () => {
    world.releases.push({ appliedAt: null, data: "", hash: "c".repeat(64), id: 40, SiteId: 1, status: "pending" });

    expect((await postStatus(status("failed"))).status).toBe(204);

    expect(releaseById(40)).toMatchObject({ status: "pending" });
  });

  test("a failed report marks the attempted release failed and keeps the error", async () => {
    const report = status("failed");
    expect((await postStatus(report)).status).toBe(204);

    expect(hubAgent()).toMatchObject({
      appliedReleaseId: HUB_PREVIOUS_RELEASE_ID,
      lastApplyAt: NOW,
      lastApplyError: report.error,
      lastApplyStatus: "failed",
    });
    expect(releaseById(HUB_RELEASE_ID)).toMatchObject({ appliedAt: null, error: report.error, status: "failed" });
    expect(releaseById(HUB_PREVIOUS_RELEASE_ID)).toMatchObject({ status: "applied" });
  });

  test("a rolled-back report marks the attempted release rolled_back and keeps the error", async () => {
    const report = status("rolled-back");
    expect((await postStatus(report)).status).toBe(204);

    expect(hubAgent()).toMatchObject({ appliedReleaseId: HUB_PREVIOUS_RELEASE_ID, lastApplyStatus: "rolled_back" });
    expect(releaseById(HUB_RELEASE_ID)).toMatchObject({ appliedAt: null, error: report.error, status: "rolled_back" });
  });

  test("a release that applies after failing drops its earlier error", async () => {
    await postStatus(status("failed"));
    expect((await postStatus(status("applied"))).status).toBe(204);

    expect(releaseById(HUB_RELEASE_ID)).toMatchObject({ appliedAt: NOW, error: null, status: "applied" });
  });

  test("a never-applied report records no drift and a heartbeat without touching releases", async () => {
    hubAgent().driftDetected = true;
    expect((await postStatus(status("never-applied"))).status).toBe(204);

    expect(hubAgent()).toMatchObject({
      appliedHash: null,
      appliedReleaseId: null,
      driftDetected: false,
      lastApplyAt: null,
      lastApplyStatus: null,
      lastSeenAt: NOW,
      peerStatus: [],
    });
    expect(releaseById(HUB_RELEASE_ID)).toMatchObject({ status: "pending" });
  });

  test("a periodic re-report of the same apply does not move the apply or release timestamps", async () => {
    await postStatus(status("applied"));
    const later = new Date(NOW.getTime() + 60_000);
    vi.setSystemTime(later);

    expect((await postStatus(status("applied"))).status).toBe(204);

    expect(hubAgent()).toMatchObject({ lastApplyAt: NOW, lastSeenAt: later });
    expect(releaseById(HUB_RELEASE_ID)).toMatchObject({ appliedAt: NOW });
  });

  test("never touches another site's release, even when the report names it", async () => {
    const report = { ...status("applied"), appliedReleaseId: CABIN_RELEASE_ID, attemptedReleaseId: CABIN_RELEASE_ID };
    expect((await postStatus(report)).status).toBe(204);

    expect(releaseById(CABIN_RELEASE_ID)).toMatchObject({ appliedAt: null, status: "pending" });
    expect(hubAgent()).toMatchObject({ appliedReleaseId: null, lastApplyStatus: "applied" });
  });

  test("updates only the authenticated site's agent", async () => {
    const report = { ...status("never-applied"), agentVersion: "9.9.9" };
    expect((await postStatus(report, { credential: CABIN_CREDENTIAL, ip: CABIN_TUNNEL_IP })).status).toBe(204);

    expect(world.agents.find((agent) => agent.siteId === 2)).toMatchObject({ version: "9.9.9" });
    expect(hubAgent()).toMatchObject({ version: null });
  });

  test("rejects a body that fails validation with 400 and changes nothing", async () => {
    for (const body of ["not json", { ...status("applied"), applyResult: "exploded" }, { agentVersion: "0.1.0" }]) {
      const response = await postStatus(body);
      expect(response.status).toBe(400);
      expect(errorResponseSchema.safeParse(await response.json()).success).toBe(true);
    }
    expect(hubAgent()).toMatchObject({ lastSeenAt: null, version: null });
  });

  test("requires agent authentication", async () => {
    expect((await postStatus(status("applied"), { credential: "wga_unknown" })).status).toBe(401);
    expect((await postStatus(status("applied"), { ip: CABIN_TUNNEL_IP })).status).toBe(403);
    expect(hubAgent()).toMatchObject({ lastSeenAt: null });
  });
});
