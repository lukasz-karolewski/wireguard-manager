import type { FC } from "react";

import { ConfigDiff } from "~/components/app/ConfigDiff";
import { ReleaseStatusBadge } from "~/components/app/ReleaseStatusBadge";
import { Badge } from "~/components/ui/badge";
import { EmptyState } from "~/components/ui/empty-state";
import PageHeader from "~/components/ui/page-header";
import { releaseStatusSchema } from "~/lib/release-status";
import { api } from "~/trpc/server";
import { plural } from "~/utils";

interface SiteDetailPageProps {
  params: Promise<{ id: string }>;
}

const SiteReleaseHistoryPage: FC<SiteDetailPageProps> = async ({ params }) => {
  const { id } = await params;
  const siteId = Number(id);
  const [data, agentStatus] = await Promise.all([
    api.site.getVersions.query({ id: siteId }),
    api.agent.getStatus.query({ siteId }),
  ]);
  const currentId = agentStatus?.appliedReleaseId ?? null;
  const versions = data.versions;
  const first = versions.at(-1);

  return (
    <>
      <PageHeader
        description={`${versions.length} ${plural(versions.length, "release")}, newest first`}
        parents={[
          { href: "/sites", label: "Sites" },
          { href: `/sites/${data.site.id}`, label: data.site.name },
        ]}
        title="Release history"
      />
      {versions.length === 0 && (
        <EmptyState description="A release is created each time this site is deployed." title="No releases yet" />
      )}

      {first && (
        <div className="flex flex-col gap-6">
          {/* Diffs between consecutive releases, newest -> oldest */}
          {versions.slice(0, -1).map((curr, idx) => {
            const prev = versions[idx + 1]; // the next element is the previous (older) release
            return (
              <ConfigDiff
                key={curr.id}
                leftLabel={`#${prev.id}`}
                newValue={curr.data} // newer
                oldValue={prev.data} // older
                rightLabel={
                  <>
                    #{curr.id} by {curr.createdBy.name}, {new Date(curr.createdAt).toLocaleString()}{" "}
                    <ReleaseStatusBadge
                      current={curr.id === currentId}
                      status={releaseStatusSchema.parse(curr.status)}
                    />
                    {curr.error ? (
                      <span className="mt-1 block whitespace-pre-wrap font-mono text-danger">{curr.error}</span>
                    ) : null}
                  </>
                }
                showUnchanged={false}
              />
            );
          })}

          <div className="overflow-hidden rounded-md border border-border bg-surface-1">
            <div className="flex items-center justify-between gap-2 border-b border-border bg-surface-2 px-3 py-2 text-caption text-ink-muted">
              <span>
                #{first.id} by {first.createdBy.name}, {new Date(first.createdAt).toLocaleString()}{" "}
                <ReleaseStatusBadge current={first.id === currentId} status={releaseStatusSchema.parse(first.status)} />
                {first.error ? (
                  <span className="mt-1 block whitespace-pre-wrap font-mono text-danger">{first.error}</span>
                ) : null}
              </span>
              <Badge className="bg-surface-1">First release</Badge>
            </div>
            <pre className="whitespace-pre-wrap px-3 py-2 font-mono text-caption leading-5 text-ink">{first.data}</pre>
          </div>
        </div>
      )}
    </>
  );
};

export default SiteReleaseHistoryPage;
