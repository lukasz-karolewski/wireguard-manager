import "server-only";

import { isIP } from "node:net";
import { env } from "~/env";
import type { Agent } from "~/generated/prisma/client";
import { db } from "~/server/db";
import { generateCIDR } from "~/server/utils/common";
import { hashCredential } from "./credential";
import type { ErrorResponse } from "./protocol";

/** A non-2xx agent API response: `{"error": "..."}` (docs/agent-protocol.md#conventions). */
export function agentError(status: number, message: string): Response {
  return Response.json({ error: message } satisfies ErrorResponse, { status });
}

export type AgentAuthResult = { agent: Agent; ok: true } | { ok: false; response: Response };

/**
 * Authenticates an agent API request: bearer credential (401) then source IP (403).
 * Callers return `response` as-is when `ok` is false.
 */
export async function authenticateAgent(request: Request): Promise<AgentAuthResult> {
  const credential = /^Bearer (\S+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!credential) return { ok: false, response: agentError(401, "missing or malformed bearer credential") };

  const agent = await db.agent.findUnique({ where: { credentialHash: hashCredential(credential) } });
  if (!agent || agent.revokedAt) return { ok: false, response: agentError(401, "unknown or revoked credential") };

  if (env.AGENT_SOURCE_IP_CHECK !== "off" && !(await isAllowedSource(agent.siteId, sourceIp(request)))) {
    return { ok: false, response: agentError(403, "source address not allowed for this agent") };
  }

  return { agent, ok: true };
}

/**
 * The TCP peer address. Route handlers can't see the socket; Next.js copies its remote address into
 * `x-forwarded-for` (only when the header is absent). The last hop is the one closest to us.
 */
function sourceIp(request: Request): string | undefined {
  const lastHop = request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim();
  if (!lastHop) return undefined;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(lastHop);
  return mapped ? mapped[1] : lastHop;
}

async function isAllowedSource(siteId: number, ip: string | undefined): Promise<boolean> {
  if (!ip || !isIP(ip)) return false;
  if (ip === "::1" || ip.startsWith("127.")) return true;

  const wgNetwork = await db.settings.findUnique({ where: { name: "wg_network" } });
  if (!wgNetwork) return false;
  return ip === generateCIDR(wgNetwork.value, siteId, 1).split("/")[0];
}
