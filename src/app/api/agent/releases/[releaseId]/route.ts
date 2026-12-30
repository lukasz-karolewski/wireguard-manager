import type { KeyObject } from "node:crypto";

import type { Agent } from "~/generated/prisma/client";
import { bringsPresharedKeys } from "~/lib/config-changes";
import { agentError, authenticateAgent } from "~/server/agent/auth";
import { type ReleaseResponse, releaseResponseSchema, sealedReleaseRequestSchema } from "~/server/agent/protocol";
import { isServableRelease } from "~/server/agent/releases";
import { importEncapsulationKey, sealRelease } from "~/server/agent/sealed-release";
import { db } from "~/server/db";

interface Context {
  params: Promise<{ releaseId: string }>;
}

/** `GET /api/agent/releases/:releaseId` — one of the caller's releases, for agents that can't ask for it sealed. */
export async function GET(request: Request, { params }: Context) {
  const result = await loadRelease(request, params);
  if (result instanceof Response) return result;

  // A deploy already refuses this, but the release may be older than the agent that asks for it. As a 4xx, the agent
  // reports it failed; it can be deployed again once the agent is updated.
  const { agent, release } = result;
  const applied = agent.appliedReleaseId
    ? await db.release.findFirst({ select: { data: true }, where: { id: agent.appliedReleaseId } })
    : null;
  if (bringsPresharedKeys(applied?.data ?? "", release.config)) {
    return agentError(426, "this release has new preshared keys; update the agent to receive them");
  }
  return Response.json(release);
}

/** `POST /api/agent/releases/:releaseId` — the same release, encrypted to the one-time key in the request. */
export async function POST(request: Request, { params }: Context) {
  const result = await loadRelease(request, params);
  if (result instanceof Response) return result;

  const body = sealedReleaseRequestSchema.safeParse(await request.json().catch(() => undefined));
  if (!body.success) return agentError(400, "invalid encapsulation key");
  let encapsulationKey: KeyObject;
  try {
    encapsulationKey = importEncapsulationKey(body.data.encapsulationKey);
  } catch {
    return agentError(400, "invalid encapsulation key");
  }
  return Response.json(sealRelease(result.release, encapsulationKey));
}

/** The rendered key-less config of one of the caller's releases, or the error response. */
async function loadRelease(
  request: Request,
  params: Context["params"],
): Promise<Response | { agent: Agent; release: ReleaseResponse }> {
  const auth = await authenticateAgent(request);
  if (!auth.ok) return auth.response;

  const { releaseId: rawReleaseId } = await params;
  if (!/^[1-9]\d*$/.test(rawReleaseId)) return agentError(400, "releaseId must be a positive integer");

  // Another site's release is reported exactly like a missing one.
  const release = await db.release.findFirst({
    include: { Site: { select: { interfaceName: true } } },
    where: { id: Number(rawReleaseId), SiteId: auth.agent.siteId },
  });
  if (!release) return agentError(404, "release not found");

  // A release stored before configs were rendered key-less is never served. 410 (not 5xx): the agent marks it
  // failed instead of reconnecting and retrying it forever.
  if (!isServableRelease(release)) return agentError(410, "release cannot be served to an agent");
  const body = releaseResponseSchema.safeParse({
    config: release.data,
    hash: release.hash,
    interfaceName: release.Site.interfaceName,
    releaseId: release.id,
  } satisfies ReleaseResponse);
  if (!body.success) return agentError(410, "release cannot be served to an agent");

  return { agent: auth.agent, release: body.data };
}
