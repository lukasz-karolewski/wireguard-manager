import type { FC } from "react";

import { ConfigDiff } from "~/components/app/ConfigDiff";
import { Badge } from "~/components/ui/badge";
import { EmptyState } from "~/components/ui/empty-state";
import PageHeader from "~/components/ui/page-header";
import { api } from "~/trpc/server";
import { plural } from "~/utils";

interface SiteDetailPageProps {
  params: Promise<{ id: string }>;
}

const SiteReleaseHistoryPage: FC<SiteDetailPageProps> = async ({ params }) => {
  const { id } = await params;
  const data = await api.site.getVersions.query({
    id: Number(id),
  });
  const versions = data.versions;
  const first = versions.at(-1);

  return (
    <>
      <PageHeader
        description={`${versions.length} ${plural(versions.length, "release")}, newest first`}
        parent={["Sites", data.site.name]}
        parentHref={`/sites/${data.site.id}`}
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
                key={`${curr.hash}-${prev.hash}`}
                leftLabel={`${prev.createdBy.name} @ ${new Date(prev.createdAt).toLocaleString()}`}
                newValue={curr.data} // newer
                oldValue={prev.data} // older
                rightLabel={`${curr.createdBy.name} @ ${new Date(curr.createdAt).toLocaleString()}`}
                showUnchanged={false}
              />
            );
          })}

          <div className="overflow-hidden rounded-md border border-border bg-surface-1">
            <div className="flex items-center justify-between gap-2 border-b border-border bg-surface-2 px-3 py-2 text-caption text-ink-muted">
              <span>
                {new Date(first.createdAt).toLocaleString()} by {first.createdBy.name}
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
