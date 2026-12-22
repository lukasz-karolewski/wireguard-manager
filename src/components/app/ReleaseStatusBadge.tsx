import type { FC } from "react";

import type { ReleaseStatus } from "~/lib/release-status";
import { Badge } from "../ui/badge";

interface Props {
  /** The site runs this release now. */
  current: boolean;
  status: ReleaseStatus;
}

/** Marks the release a site runs now and those that are waiting or went wrong. Past releases need no badge. */
export const ReleaseStatusBadge: FC<Props> = ({ current, status }) => {
  if (current) return <Badge variant="success">Current</Badge>;
  switch (status) {
    case "failed":
      return <Badge variant="danger">Failed</Badge>;
    case "pending":
      return <Badge variant="neutral">Pending</Badge>;
    case "rolled_back":
      return <Badge variant="warning">Rolled back</Badge>;
    default:
      return null;
  }
};
