import { z } from "zod";

/**
 * Lifecycle of a Release (stored in `Release.status`):
 * - `pending`: deployed, not yet reported by the site's agent;
 * - `applied` / `failed` / `rolled_back`: the outcome the agent reported (its `applyResult`);
 * - `superseded`: never applied, and a newer release of the site has been applied since (or a legacy pre-agent
 *   release that no agent may apply).
 */
export const releaseStatusSchema = z.enum(["pending", "applied", "failed", "rolled_back", "superseded"]);
export type ReleaseStatus = z.infer<typeof releaseStatusSchema>;

/** The outcomes an agent can report for an apply: a subset of the release statuses. */
export const applyResultSchema = releaseStatusSchema.extract(["applied", "failed", "rolled_back"]);
export type ApplyResult = z.infer<typeof applyResultSchema>;

/**
 * Whether a site needs a Deploy: its rendered config differs from its latest release, or that release didn't end
 * up running (failed, rolled back or superseded), so deploying the same config again is a legitimate retry.
 */
export function needsDeploy(renderedHash: string, latest: { hash: string; status: string } | null | undefined) {
  if (!latest || latest.hash !== renderedHash) return true;
  return latest.status !== "pending" && latest.status !== "applied";
}
