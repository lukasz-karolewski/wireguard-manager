import { ServerStackIcon } from "@heroicons/react/24/outline";
import type { FC } from "react";

import { EmptyState } from "~/components/ui/empty-state";
import type { RouterOutputs } from "~/trpc/shared";

import { AddSiteButton } from "./AddSiteButton";
import { SiteItem } from "./SiteItem";

interface SiteGridProps {
  sites: (RouterOutputs["site"]["getAll"][number] & {
    needsUpdate?: boolean;
    remoteConfigCheckedAt?: Date | null;
    remoteConfigHash?: null | string;
    remoteRefreshError?: string;
  })[];
  isLoading?: boolean;
}

export const SiteGrid: FC<SiteGridProps> = ({ sites, isLoading }) => {
  if (isLoading) {
    return (
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[1, 2, 3].map((i) => (
          <div className="h-48 animate-pulse rounded-lg border border-border bg-surface-1 shadow-sm" key={i} />
        ))}
      </div>
    );
  }

  if (sites.length === 0) {
    return (
      <EmptyState
        action={<AddSiteButton />}
        description="Sites are the WireGuard endpoints your clients connect to."
        icon={<ServerStackIcon />}
        title="No sites yet"
      />
    );
  }

  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {[...sites]
        .sort((a, _b) => (a.isDefault ? -1 : 1))
        .map((site) => (
          <SiteItem key={site.id} site={site} />
        ))}
    </div>
  );
};
