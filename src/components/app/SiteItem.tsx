"use client";

import { ArrowPathIcon, ExclamationTriangleIcon } from "@heroicons/react/24/outline";
import { type FC, useEffect, useState } from "react";

import { cn } from "~/lib/cn";
import { api } from "~/trpc/react";
import type { RouterOutputs } from "~/trpc/shared";

import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import Link from "../ui/link";
import { StatusDot } from "../ui/status-dot";
import { StatusIndicator } from "../ui/status-indicator";

interface SiteConfigProps {
  site: NonNullable<RouterOutputs["site"]["getAll"][number]> & {
    needsUpdate?: boolean;
    remoteConfigCheckedAt?: Date | null;
    remoteConfigHash?: null | string;
    remoteRefreshError?: string;
  };
}
export const SiteItem: FC<SiteConfigProps> = ({ site }) => {
  const [localNeedsUpdate, setLocalNeedsUpdate] = useState(site.needsUpdate);
  const [localCheckedAt, setLocalCheckedAt] = useState<Date | null | string>(site.remoteConfigCheckedAt ?? null);
  const [localRefreshError, setLocalRefreshError] = useState<string | undefined>(site.remoteRefreshError);

  const { isPending: isRefreshing, mutate: refreshRemoteConfig } = api.site.refreshRemoteConfig.useMutation({
    onError: (err) => {
      setLocalRefreshError(err.message);
    },
    onSuccess: (data) => {
      if (data.needsUpdate !== undefined) {
        setLocalNeedsUpdate(data.needsUpdate);
      }
      if (data.remoteConfigCheckedAt) {
        setLocalCheckedAt(data.remoteConfigCheckedAt);
      }
      setLocalRefreshError(data.errorMessage);
    },
  });

  // Auto-trigger a status check after mount without blocking UI
  useEffect(() => {
    if (!site.hostname) return;

    // Let backend decide caching; do not force
    refreshRemoteConfig({ id: site.id });
  }, [site.hostname, site.id, refreshRemoteConfig]);
  const needsUpdate = localNeedsUpdate;
  const refreshError = localRefreshError ?? site.remoteRefreshError;

  const status: { label: string; tone: "danger" | "neutral" | "success" | "warning" } = isRefreshing
    ? { label: "Checking…", tone: "neutral" }
    : localRefreshError
      ? { label: "Refresh failed", tone: "danger" }
      : needsUpdate === undefined
        ? { label: site.hostname ? "Status unknown" : "Local config", tone: "neutral" }
        : needsUpdate
          ? { label: "Out of sync", tone: "warning" }
          : { label: "Up to date", tone: "success" };

  return (
    <Link
      activeClassName=""
      className={cn(
        "group block overflow-hidden rounded-lg border border-border bg-surface-1 shadow-sm transition-colors duration-150",
        "hover:border-border-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
      )}
      href={`/sites/${site.id}#${site.name}`}
    >
      <StatusIndicator type={localRefreshError ? "error" : site.isDefault ? "default" : "active"} />

      <div className="p-5">
        <div className="mb-3 flex min-w-0 items-center gap-2">
          <h3 className="truncate">{site.name}</h3>
          {site.isDefault && <Badge variant="accent">Default</Badge>}
        </div>

        <dl className="mb-4 grid grid-cols-[72px_minmax(0,1fr)] gap-x-2 gap-y-1.5 text-label">
          <dt className="text-ink-muted">Endpoint</dt>
          <dd className="truncate font-mono text-caption leading-5">{site.endpointAddress}</dd>
          <dt className="text-ink-muted">Network</dt>
          <dd className="truncate font-mono text-caption leading-5">{site.assignedNetwork}</dd>
          {site.hostname && (
            <>
              <dt className="text-ink-muted">Host</dt>
              <dd className="truncate font-mono text-caption leading-5">{site.hostname}</dd>
            </>
          )}
        </dl>

        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2 text-label text-ink-muted">
            <StatusDot color={status.tone} />
            <span className="truncate">
              {status.label}
              {localCheckedAt && ` · checked ${new Date(localCheckedAt).toLocaleTimeString()}`}
            </span>
          </div>
          {site.hostname && (
            <Button
              aria-label="Refresh remote status"
              disabled={isRefreshing}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                refreshRemoteConfig({ force: true, id: site.id });
              }}
              size="icon-sm"
              title="Refresh remote status"
              variant="ghost"
            >
              <ArrowPathIcon className={cn({ "animate-spin": isRefreshing })} />
            </Button>
          )}
        </div>

        {refreshError && (
          <p className="mt-3 flex items-start gap-2 rounded-sm bg-danger/10 px-2.5 py-2 text-label text-danger">
            <ExclamationTriangleIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            <span className="min-w-0 break-words">Remote refresh failed: {refreshError}</span>
          </p>
        )}
      </div>
    </Link>
  );
};
