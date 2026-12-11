import type { FC } from "react";

import { Badge } from "../ui/badge";

const RELEASE_STATUSES = {
  applied: { label: "Applied", variant: "success" },
  failed: { label: "Failed", variant: "danger" },
  pending: { label: "Pending", variant: "neutral" },
  rolled_back: { label: "Rolled back", variant: "warning" },
} as const;

/** The outcome an agent reported for a release: pending | applied | failed | rolled_back. */
export const ReleaseStatusBadge: FC<{ status: string }> = ({ status }) => {
  const known = RELEASE_STATUSES[status as keyof typeof RELEASE_STATUSES];
  return <Badge variant={known?.variant ?? "neutral"}>{known?.label ?? status}</Badge>;
};
