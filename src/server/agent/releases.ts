import "server-only";

import type { PrismaClient } from "~/generated/prisma/client";
import type { ReleaseStatus } from "~/lib/release-status";
import { configHashSchema, keylessConfigSchema, type ReleaseEvent } from "./protocol";

/**
 * Whether a stored release may be handed to an agent: a key-less render with a well-formed hash. Releases stored
 * before configs were rendered key-less are not, and must never reach an agent (docs/agent-protocol.md).
 */
export function isServableRelease(release: { data: string; hash: string }): boolean {
  return keylessConfigSchema.safeParse(release.data).success && configHashSchema.safeParse(release.hash).success;
}

/**
 * The release a site's agent should run: the site's newest release that is not superseded, if it can be served.
 * Null when there is none, or when the newest one can't be served (an agent is never pointed at it).
 */
export async function findDesiredRelease(
  db: Pick<PrismaClient, "release">,
  siteId: number,
): Promise<ReleaseEvent | null> {
  const release = await db.release.findFirst({
    orderBy: { id: "desc" },
    select: { data: true, hash: true, id: true },
    where: { SiteId: siteId, status: { not: "superseded" satisfies ReleaseStatus } },
  });
  if (!release) return null;
  if (!isServableRelease(release)) {
    console.error(`agent events: release ${release.id} of site ${siteId} is not a key-less render; not advertised`);
    return null;
  }
  return { hash: release.hash, releaseId: release.id };
}
