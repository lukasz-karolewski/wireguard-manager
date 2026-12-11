import type { ReleaseStatus } from "~/lib/release-status";
import { agentError, authenticateAgent } from "~/server/agent/auth";
import { statusRequestSchema } from "~/server/agent/protocol";
import { db } from "~/server/db";

/** `POST /api/agent/status` — the agent reports what it runs, its last apply outcome, drift and peers. */
export async function POST(request: Request) {
  const auth = await authenticateAgent(request);
  if (!auth.ok) return auth.response;
  const { agent } = auth;

  const parsed = statusRequestSchema.safeParse(await request.json().catch(() => undefined));
  if (!parsed.success) return agentError(400, "invalid status report");
  const report = parsed.data;
  const now = new Date();

  await db.$transaction(async (tx) => {
    // Release ids come from the agent: only ever trust (and touch) ones belonging to its own site.
    const reportedIds = [report.appliedReleaseId, report.attemptedReleaseId].filter((id) => id !== null);
    const ownReleases = await tx.release.findMany({
      select: { id: true, status: true },
      where: { id: { in: reportedIds }, SiteId: agent.siteId },
    });
    const ownAppliedReleaseId = ownReleases.some((release) => release.id === report.appliedReleaseId)
      ? report.appliedReleaseId
      : null;
    const attempted = ownReleases.find((release) => release.id === report.attemptedReleaseId);

    // Status is re-sent periodically; only a changed outcome counts as a new apply.
    const releaseChanged = !!report.applyResult && !!attempted && attempted.status !== report.applyResult;
    if (releaseChanged) {
      const applied = report.applyResult === "applied";
      await tx.release.update({
        data: {
          appliedAt: applied ? now : undefined,
          error: applied ? null : (report.error ?? null),
          status: report.applyResult! satisfies ReleaseStatus,
        },
        where: { id: attempted.id },
      });
      if (applied) {
        // Older releases still waiting were never applied and now never will be.
        await tx.release.updateMany({
          data: { status: "superseded" satisfies ReleaseStatus },
          where: { id: { lt: attempted.id }, SiteId: agent.siteId, status: "pending" satisfies ReleaseStatus },
        });
      }
    }
    const applyChanged =
      releaseChanged || report.applyResult !== agent.lastApplyStatus || (report.error ?? null) !== agent.lastApplyError;

    await tx.agent.update({
      data: {
        appliedHash: report.appliedHash,
        appliedReleaseId: ownAppliedReleaseId,
        driftDetected: report.drift,
        lastSeenAt: now,
        peerStatus: report.peers,
        version: report.agentVersion,
        ...(report.applyResult && applyChanged
          ? { lastApplyAt: now, lastApplyError: report.error ?? null, lastApplyStatus: report.applyResult }
          : {}),
      },
      where: { id: agent.id },
    });
  });

  return new Response(null, { status: 204 });
}
