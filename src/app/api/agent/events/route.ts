import { authenticateAgent } from "~/server/agent/auth";
import {
  type AgentStreamEvent,
  HEARTBEAT_INTERVAL_MS,
  streamClosed,
  streamOpened,
  subscribeToSite,
} from "~/server/agent/events";
import type { ReleaseEvent, SettingsEvent } from "~/server/agent/protocol";
import { findDesiredRelease } from "~/server/agent/releases";
import { db } from "~/server/db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const encoder = new TextEncoder();
// Explicit key list so the wire order matches `protocol/fixtures/event.release.json`.
const releaseFrame = (release: ReleaseEvent) =>
  `event: release\ndata: ${JSON.stringify(release, ["releaseId", "hash"])}\n\n`;
const settingsFrame = (settings: SettingsEvent) =>
  `event: settings\ndata: ${JSON.stringify(settings, ["autoUpdate"])}\n\n`;
const UPDATE_FRAME = "event: update\ndata: {}\n\n";

/**
 * `GET /api/agent/events` — SSE stream to a site's agent: its settings and the current desired release on
 * connect, changed settings, a new release on every Deploy, requests to update itself, and a heartbeat comment.
 * The agent counts as connected while any of its streams is open.
 */
export async function GET(request: Request) {
  const auth = await authenticateAgent(request);
  if (!auth.ok) return auth.response;
  const { siteId } = auth.agent;

  let stop: (options?: { cancelled?: boolean }) => void = () => {};

  const body = new ReadableStream<Uint8Array>({
    cancel: () => stop({ cancelled: true }),
    start(controller) {
      let open = true;
      const send = (frame: string) => {
        if (open) controller.enqueue(encoder.encode(frame));
      };
      // Release ids only grow, so anything at or below the last one sent is stale (e.g. the current release read
      // on connect resolving after a Deploy was already pushed) and must not make the agent go backwards.
      let lastReleaseId = 0;
      const sendRelease = (release: ReleaseEvent) => {
        if (release.releaseId <= lastReleaseId) return;
        lastReleaseId = release.releaseId;
        send(releaseFrame(release));
      };

      // Settings pushed while connecting are newer than the ones read on connect.
      let settingsSent = false;
      const sendSettings = (settings: SettingsEvent) => {
        settingsSent = true;
        send(settingsFrame(settings));
      };

      const unsubscribe = subscribeToSite(siteId, (event: AgentStreamEvent) => {
        if (event.type === "release") sendRelease(event.release);
        else if (event.type === "settings") sendSettings(event.settings);
        else if (event.type === "update") send(UPDATE_FRAME);
        else stop();
      });
      const heartbeat = setInterval(() => send(": heartbeat\n\n"), HEARTBEAT_INTERVAL_MS);
      const onAbort = () => stop();
      request.signal.addEventListener("abort", onAbort);

      stop = ({ cancelled = false } = {}) => {
        if (!open) return;
        open = false;
        unsubscribe();
        clearInterval(heartbeat);
        request.signal.removeEventListener("abort", onAbort);
        if (!cancelled) controller.close();
        const stillOpen = streamClosed(siteId);
        void recordConnection(siteId, stillOpen > 0);
      };

      streamOpened(siteId);
      send(": connected\n\n");
      // Subscribed before reading the settings and release, so a change landing in between is not missed.
      void (async () => {
        await recordConnection(siteId, true);
        // Read separately: if this fails the stream ends and the agent retries, rather than run on old settings.
        const agent = await db.agent.findUnique({ select: { autoUpdate: true }, where: { siteId } });
        if (agent && !settingsSent) sendSettings({ autoUpdate: agent.autoUpdate });
        const desired = await findDesiredRelease(db, siteId);
        if (desired) sendRelease(desired);
      })().catch((error: unknown) => {
        console.error("agent events: failed to start stream", error);
        stop();
      });

      if (request.signal.aborted) stop();
    },
  });

  return new Response(body, {
    headers: { "cache-control": "no-cache, no-transform", "content-type": "text/event-stream" },
  });
}

async function recordConnection(siteId: number, connected: boolean) {
  try {
    await db.agent.update({ data: { connected, lastSeenAt: new Date() }, where: { siteId } });
  } catch (error) {
    // e.g. the site (and its agent) was deleted while the stream was open.
    console.error("agent events: failed to record connection state", error);
  }
}
