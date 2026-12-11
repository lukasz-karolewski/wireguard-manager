import type { PrismaClient } from "~/generated/prisma/client";

/**
 * Marks every agent offline. Run once when the master starts: `Agent.connected` mirrors the open SSE streams of
 * this process, and none survive a restart, so any `connected = true` left in the database is stale. Agents
 * reconnect on their own and are marked online again.
 */
export async function resetAgentConnections(db: Pick<PrismaClient, "agent">): Promise<number> {
  const { count } = await db.agent.updateMany({ data: { connected: false }, where: { connected: true } });
  return count;
}
