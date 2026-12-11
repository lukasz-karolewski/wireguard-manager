import type { FC } from "react";

import type { RouterOutputs } from "~/trpc/shared";
import { cardClassName } from "../ui/card";
import { Timestamp } from "../ui/timestamp";
import { ReleaseStatusBadge } from "./ReleaseStatusBadge";

interface Props {
  releases: RouterOutputs["agent"]["getReleases"];
}

/** A site's recent releases, newest first, with the outcome the agent reported for each. */
export const ReleaseList: FC<Props> = ({ releases }) => {
  if (releases.length === 0) {
    return <p className="text-label text-ink-muted">No releases yet. Deploy the site to create one.</p>;
  }

  return (
    <ul className={`${cardClassName} divide-y divide-border`}>
      {releases.map((release) => (
        <li className="flex flex-col gap-1.5 px-4 py-3" key={release.id}>
          <div className="flex flex-wrap items-center gap-2 text-label">
            <span className="font-mono text-ink">#{release.id}</span>
            <ReleaseStatusBadge status={release.status} />
            <span className="text-caption text-ink-muted">
              Created <Timestamp value={release.createdAt} /> by {release.createdBy}
            </span>
            {release.appliedAt ? (
              <span className="text-caption text-ink-muted">
                · Applied <Timestamp value={release.appliedAt} />
              </span>
            ) : null}
          </div>
          {release.error ? (
            <pre className="whitespace-pre-wrap rounded-md border border-danger/30 bg-danger/10 px-3 py-2 font-mono text-caption text-danger">
              {release.error}
            </pre>
          ) : null}
        </li>
      ))}
    </ul>
  );
};
