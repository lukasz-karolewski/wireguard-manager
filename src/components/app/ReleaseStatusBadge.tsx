import type { FC } from "react";

import type { ReleaseStatus } from "~/lib/release-status";
import { Badge } from "../ui/badge";

const RELEASE_STATUSES = {
  applied: { label: "Applied", variant: "success" },
  failed: { label: "Failed", variant: "danger" },
  pending: { label: "Pending", variant: "neutral" },
  rolled_back: { label: "Rolled back", variant: "warning" },
  superseded: { label: "Superseded", variant: "neutral" },
} as const satisfies Record<ReleaseStatus, { label: string; variant: string }>;

/** A release's status: pending, the outcome its agent reported, or superseded by a newer applied release. */
export const ReleaseStatusBadge: FC<{ status: ReleaseStatus }> = ({ status }) => {
  const { label, variant } = RELEASE_STATUSES[status];
  return <Badge variant={variant}>{label}</Badge>;
};
