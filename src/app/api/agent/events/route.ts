import { authenticateAgent } from "~/server/agent/auth";
import { type AgentStreamEvent, streamClosed, streamOpened, subscribeToSite } from "~/server/agent/events";
import type { ReleaseEvent } from "~/server/agent/protocol";
import { db } from "~/server/db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** Comment line sent about every 25 s so the agent can tell a live stream from a dead one. */
export const HEARTBEAT_INTERVAL_MS = 25_000;

const encoder = new TextEncoder();
// Explicit key list so the wire order matches `protocol/fixtures/event.release.json`.
const releaseFrame = (release: ReleaseEvent) =>
  `event: release\ndata: ${JSON.stringify(release, ["releaseId", "hash"])}\n\n`;

/**
 * `GET /api/agent/events` — SSE stream to a site's agent: the current desired release on connect, a new one on
 * every Deploy, a heartbeat comment, and the agent counts as connected while any of its streams is open.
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

      const unsubscribe = subscribeToSite(siteId, (event: AgentStreamEvent) => {
        if (event.type === "release") sendRelease(event.release);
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
      // Subscribed before reading the current release, so a Deploy landing in between is not missed.
      void (async () => {
        await recordConnection(siteId, true);
        const current = await db.release.findFirst({
          orderBy: { id: "desc" },
          select: { hash: true, id: true },
          where: { SiteId: siteId },
        });
        if (current) sendRelease({ hash: current.hash, releaseId: current.id });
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
