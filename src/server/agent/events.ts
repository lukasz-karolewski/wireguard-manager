import { EventEmitter } from "node:events";
import type { ReleaseEvent, SettingsEvent } from "./protocol";

/**
 * In-process fan-out from mutations (Deploy, settings, update, revoke, rotate) to the site agents' open SSE streams
 * (`GET /api/agent/events`). No external broker: the master is a single Node process.
 */
/** Comment line sent on every open stream about every 25 s so the agent can tell a live stream from a dead one. */
export const HEARTBEAT_INTERVAL_MS = 25_000;

export type AgentStreamEvent =
  | { release: ReleaseEvent; type: "release" }
  | { settings: SettingsEvent; type: "settings" }
  | { type: "close" }
  | { type: "update" };
export type AgentStreamListener = (event: AgentStreamEvent) => void;

interface AgentStreamHub {
  emitter: EventEmitter;
  /** Open streams per site; the site's agent is connected while its count is positive. */
  openStreams: Map<number, number>;
}

// Kept on globalThis so route handlers and tRPC share one hub, and it survives Next dev HMR module reloads.
const globalForAgentStreams = globalThis as typeof globalThis & { agentStreamHub?: AgentStreamHub };

function hub(): AgentStreamHub {
  globalForAgentStreams.agentStreamHub ??= { emitter: new EventEmitter().setMaxListeners(0), openStreams: new Map() };
  return globalForAgentStreams.agentStreamHub;
}

const channel = (siteId: number) => `site:${siteId}`;

/** Listens for events addressed to a site's streams; returns the unsubscribe function. */
export function subscribeToSite(siteId: number, listener: AgentStreamListener): () => void {
  const { emitter } = hub();
  emitter.on(channel(siteId), listener);
  return () => emitter.off(channel(siteId), listener);
}

/** Pushes a new desired release (a Deploy) to every open stream of the site. */
export function announceRelease(siteId: number, release: ReleaseEvent): void {
  hub().emitter.emit(channel(siteId), { release, type: "release" } satisfies AgentStreamEvent);
}

/** Pushes changed settings to every open stream of the site; an offline agent gets them when it connects. */
export function announceSettings(siteId: number, settings: SettingsEvent): void {
  hub().emitter.emit(channel(siteId), { settings, type: "settings" } satisfies AgentStreamEvent);
}

/** Asks the site's agent to look for a new agent version now. False when it has no open stream to receive it. */
export function announceUpdate(siteId: number): boolean {
  return hub().emitter.emit(channel(siteId), { type: "update" } satisfies AgentStreamEvent);
}

/** Ends every open stream of the site, e.g. after its credential was revoked or rotated. */
export function closeSiteStreams(siteId: number): void {
  hub().emitter.emit(channel(siteId), { type: "close" } satisfies AgentStreamEvent);
}

/** Records a stream opening; returns the number of streams now open for the site. */
export function streamOpened(siteId: number): number {
  const { openStreams } = hub();
  const count = (openStreams.get(siteId) ?? 0) + 1;
  openStreams.set(siteId, count);
  return count;
}

/** Records a stream closing; returns the number of streams still open for the site. */
export function streamClosed(siteId: number): number {
  const { openStreams } = hub();
  const count = Math.max((openStreams.get(siteId) ?? 0) - 1, 0);
  if (count === 0) openStreams.delete(siteId);
  else openStreams.set(siteId, count);
  return count;
}
