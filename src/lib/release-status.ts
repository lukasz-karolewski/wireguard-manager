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
