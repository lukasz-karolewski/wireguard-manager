import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  announceRelease,
  announceSettings,
  announceUpdate,
  closeSiteStreams,
  HEARTBEAT_INTERVAL_MS,
} from "~/server/agent/events";
import { errorResponseSchema, releaseEventSchema } from "~/server/agent/protocol";
import type { FakeAgentWorld } from "~/server/agent/testing/fake-db";
import { readFixture, readJsonFixture } from "~/server/agent/testing/fixtures";
import {
  agentRequest,
  CABIN_CREDENTIAL,
  CABIN_TUNNEL_IP,
  HUB_CREDENTIAL,
  HUB_TUNNEL_IP,
  seedAgentWorld,
} from "~/server/agent/testing/seed";
import { db } from "~/server/db";
import { GET } from "./route";

const agentEnv = vi.hoisted(() => ({ AGENT_SOURCE_IP_CHECK: "on" as "on" | "off" }));
vi.mock("~/env", () => ({ env: agentEnv }));
const world = vi.hoisted(() => ({}) as FakeAgentWorld);
vi.mock("server-only", () => ({}));
vi.mock("~/server/db", async () => ({ db: (await import("~/server/agent/testing/fake-db")).createFakeDb(world) }));

const NOW = new Date("2026-12-11T12:00:00Z");
const settle = () => new Promise((resolve) => setImmediate(resolve));
const NEW_RELEASE = { hash: "a".repeat(64), releaseId: 44 };
const releaseFrame = (release: { hash: string; releaseId: number }) =>
  `event: release\ndata: {"releaseId":${release.releaseId},"hash":"${release.hash}"}\n\n`;
const SETTINGS_OFF = 'event: settings\ndata: {"autoUpdate":false}\n\n';
const openControllers: AbortController[] = [];

/** Opens the SSE stream as the hub's agent and returns a reader that accumulates the text received so far. */
async function connect({ credential = HUB_CREDENTIAL, ip = HUB_TUNNEL_IP } = {}) {
  const controller = new AbortController();
  openControllers.push(controller);
  const response = await GET(agentRequest("/api/agent/events", { credential, ip, signal: controller.signal }));
  let text = "";
  let done = false;
  const reader = response.body?.getReader();
  const decoder = new TextDecoder();
  const pump = (async () => {
    if (!reader) return;
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      text += decoder.decode(chunk.value, { stream: true });
    }
    done = true;
  })();
  await settle();
  return { abort: () => controller.abort(), closed: () => done, pump, response, text: () => text };
}

const hubAgent = () => world.agents.find((agent) => agent.siteId === 1)!;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ["Date", "setInterval", "clearInterval"] });
  agentEnv.AGENT_SOURCE_IP_CHECK = "on";
  Object.assign(world, seedAgentWorld());
});

afterEach(async () => {
  for (const controller of openControllers.splice(0)) controller.abort();
  await settle();
  vi.useRealTimers();
});

describe("GET /api/agent/events", () => {
  test("opens an SSE stream with the connected comment and the site's settings and current release", async () => {
    const stream = await connect();

    expect(stream.response.status).toBe(200);
    expect(stream.response.headers.get("content-type")).toBe("text/event-stream");
    expect(stream.response.headers.get("cache-control")).toContain("no-cache");
    const expected = readFixture("events.stream.txt").replace(": heartbeat\n\n", "");
    expect(stream.text()).toBe(expected.replace(": connected\n\n", `: connected\n\n${SETTINGS_OFF}`));
  });

  test("the release event's data is the protocol's release event", async () => {
    const stream = await connect();
    const data = /^event: release\ndata: (.*)$/m.exec(stream.text())?.[1];
    expect(releaseEventSchema.parse(JSON.parse(data!))).toEqual({
      hash: readJsonFixture<{ hash: string }>("event.release.json").hash,
      releaseId: 42,
    });
  });

  test("sends no release when the site has no release yet", async () => {
    world.releases = world.releases.filter((release) => release.SiteId !== 1);
    const stream = await connect();
    expect(stream.text()).toBe(`: connected\n\n${SETTINGS_OFF}`);
  });

  test("never advertises a release that is not a key-less render, so the agent can't loop on it", async () => {
    const legacy = readFixture("site-config.injected.conf");
    world.releases.push({ appliedAt: null, data: legacy, hash: "d".repeat(64), id: 45, SiteId: 1, status: "pending" });

    const stream = await connect();

    expect(stream.text()).toBe(`: connected\n\n${SETTINGS_OFF}`);
  });

  test("does not advertise superseded releases as the current one", async () => {
    world.releases.push({
      appliedAt: null,
      data: readFixture("site-config.conf"),
      hash: "d".repeat(64),
      id: 45,
      SiteId: 1,
      status: "superseded",
    });

    const stream = await connect();

    expect(stream.text()).toContain('"releaseId":42');
    expect(stream.text()).not.toContain('"releaseId":45');
  });

  test("pushes every Deploy for the site, and none for other sites", async () => {
    const stream = await connect();
    const before = stream.text();

    announceRelease(1, NEW_RELEASE);
    announceRelease(2, { hash: "b".repeat(64), releaseId: 45 });
    await settle();

    expect(stream.text()).toBe(before + releaseFrame(NEW_RELEASE));
  });

  test("sends the agent its stored settings and pushes changes to them", async () => {
    hubAgent().autoUpdate = true;
    const stream = await connect();
    const on = `event: settings\ndata: ${JSON.stringify(readJsonFixture("event.settings.json"))}\n\n`;
    expect(stream.text()).toContain(on);
    const before = stream.text();

    announceSettings(1, { autoUpdate: false });
    announceSettings(2, { autoUpdate: true });
    await settle();

    expect(stream.text()).toBe(before + SETTINGS_OFF);
  });

  test("sends the settings even when recording the connection fails", async () => {
    const update = vi.spyOn(db.agent, "update").mockRejectedValueOnce(new Error("database is locked"));
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    const stream = await connect();

    expect(stream.text()).toContain(SETTINGS_OFF);
    update.mockRestore();
    logged.mockRestore();
  });

  test("ends the stream when the settings can't be read, so the agent retries", async () => {
    vi.spyOn(db.agent, "findUnique")
      .mockResolvedValueOnce(hubAgent() as never) // authentication
      .mockRejectedValueOnce(new Error("database is locked"));
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    const stream = await connect();

    expect(stream.closed()).toBe(true);
    expect(stream.text()).toBe(": connected\n\n");
    vi.mocked(db.agent.findUnique).mockRestore();
    logged.mockRestore();
  });

  test("pushes an update request to the site's agent, and reports when nobody is connected", async () => {
    const stream = await connect();
    const before = stream.text();

    expect(announceUpdate(1)).toBe(true);
    expect(announceUpdate(2)).toBe(false);
    await settle();

    expect(stream.text()).toBe(`${before}event: update\ndata: ${readFixture("event.update.json").trim()}\n\n`);
  });

  test("never follows a Deploy pushed while connecting with the older current release", async () => {
    const controller = new AbortController();
    openControllers.push(controller);
    const response = await GET(
      agentRequest("/api/agent/events", { credential: HUB_CREDENTIAL, ip: HUB_TUNNEL_IP, signal: controller.signal }),
    );
    // Lands before the stream has read the site's current release (still 42 in the database snapshot).
    announceRelease(1, NEW_RELEASE);
    const reader = response.body!.getReader();
    await settle();
    let text = "";
    const decoder = new TextDecoder();
    controller.abort();
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      text += decoder.decode(chunk.value, { stream: true });
    }

    expect(text).toBe(`: connected\n\n${releaseFrame(NEW_RELEASE)}${SETTINGS_OFF}`);
  });

  test("sends a heartbeat comment every 25 seconds", async () => {
    const stream = await connect();
    const before = stream.text();

    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS - 1);
    await settle();
    expect(stream.text()).toBe(before);

    vi.advanceTimersByTime(1);
    await settle();
    expect(stream.text()).toBe(`${before}: heartbeat\n\n`);

    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
    await settle();
    expect(stream.text()).toBe(`${before}: heartbeat\n\n: heartbeat\n\n`);
    expect(HEARTBEAT_INTERVAL_MS).toBe(25_000);
  });

  test("marks the agent online when the stream opens and offline when it is aborted", async () => {
    const stream = await connect();
    expect(hubAgent()).toMatchObject({ connected: true, lastSeenAt: NOW });

    const later = new Date(NOW.getTime() + 90_000);
    vi.setSystemTime(later);
    stream.abort();
    await stream.pump;
    await settle();

    expect(stream.closed()).toBe(true);
    expect(hubAgent()).toMatchObject({ connected: false, lastSeenAt: later });
  });

  test("stays online until the last of several streams for the site closes", async () => {
    const first = await connect();
    const second = await connect();

    first.abort();
    await settle();
    expect(hubAgent()).toMatchObject({ connected: true });

    announceRelease(1, NEW_RELEASE);
    await settle();
    expect(second.text()).toContain(releaseFrame(NEW_RELEASE));

    second.abort();
    await settle();
    expect(hubAgent()).toMatchObject({ connected: false });
  });

  test("stops pushing after the stream is aborted", async () => {
    const stream = await connect();
    stream.abort();
    await settle();
    const after = stream.text();

    announceRelease(1, NEW_RELEASE);
    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
    await settle();

    expect(stream.text()).toBe(after);
  });

  test("closing a site's streams (revoke / rotate) ends them and marks the agent offline", async () => {
    const hub = await connect();
    const cabin = await connect({ credential: CABIN_CREDENTIAL, ip: CABIN_TUNNEL_IP });

    closeSiteStreams(1);
    await hub.pump;
    await settle();

    expect(hub.closed()).toBe(true);
    expect(hubAgent()).toMatchObject({ connected: false });
    expect(cabin.closed()).toBe(false);
    expect(world.agents.find((agent) => agent.siteId === 2)).toMatchObject({ connected: true });
  });

  test("requires agent authentication and opens no stream on failure", async () => {
    for (const [options, status] of [
      [{ credential: "wga_unknown" }, 401],
      [{ ip: CABIN_TUNNEL_IP }, 403],
    ] as const) {
      const response = await GET(
        agentRequest("/api/agent/events", { ...{ credential: HUB_CREDENTIAL, ip: HUB_TUNNEL_IP }, ...options }),
      );
      expect(response.status).toBe(status);
      expect(errorResponseSchema.safeParse(await response.json()).success).toBe(true);
    }
    expect(hubAgent()).toMatchObject({ connected: false, lastSeenAt: null });
  });
});
