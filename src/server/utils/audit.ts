import type { PrismaClient } from "~/generated/prisma/client";

import type { ActionType } from "./types";

/** Records an action on a site in the audit log. Pass the transaction client to make it part of the change. */
export function recordSiteAudit(
  db: Pick<PrismaClient, "auditLog">,
  { actionType, data, siteId, userId }: { actionType: ActionType; data?: unknown; siteId: number; userId: string },
) {
  return db.auditLog.create({
    data: {
      actionType,
      changedModel: "site",
      changedModelId: siteId,
      createdById: userId,
      data: data === undefined ? "" : JSON.stringify(data),
    },
  });
}
