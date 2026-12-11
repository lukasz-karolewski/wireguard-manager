import { agentError, authenticateAgent } from "~/server/agent/auth";
import { type ReleaseResponse, releaseResponseSchema } from "~/server/agent/protocol";
import { db } from "~/server/db";

/** `GET /api/agent/releases/:releaseId` — the rendered key-less config of one of the caller's releases. */
export async function GET(request: Request, { params }: { params: Promise<{ releaseId: string }> }) {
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

  const body = releaseResponseSchema.safeParse({
    config: release.data,
    hash: release.hash,
    interfaceName: release.Site.interfaceName,
    releaseId: release.id,
  } satisfies ReleaseResponse);
  // e.g. a release stored before configs were rendered key-less: never serve it.
  if (!body.success) return agentError(500, "release cannot be served to an agent");

  return Response.json(body.data);
}
