import type { FC } from "react";

import type { RouterOutputs } from "~/trpc/shared";
import { cardClassName } from "../ui/card";
import { RelativeTime } from "../ui/timestamp";
import { ReleaseStatusBadge } from "./ReleaseStatusBadge";

interface Props {
  /** The release the site runs now. */
  currentId: number | null;
  releases: RouterOutputs["agent"]["getReleases"];
}

/** A site's recent releases, newest first, with how each ended. Errors are in the release history. */
export const ReleaseList: FC<Props> = ({ currentId, releases }) => {
  if (releases.length === 0) {
    return <p className="text-label text-ink-muted">No releases yet. Deploy the site to create one.</p>;
  }

  return (
    <ul className={`${cardClassName} divide-y divide-border`}>
      {releases.map((release) => (
        <li className="flex flex-wrap items-center gap-2 px-4 py-3 text-label" key={release.id}>
          <span className="font-mono text-ink">#{release.id}</span>
          <ReleaseStatusBadge current={release.id === currentId} status={release.status} />
          <span className="text-caption text-ink-muted">
            Deployed <RelativeTime value={release.createdAt} /> by {release.createdBy}
          </span>
          {release.appliedAt ? (
            <span className="text-caption text-ink-muted">
              · applied <RelativeTime value={release.appliedAt} />
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  );
};
