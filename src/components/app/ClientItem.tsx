"use client";

import { ArrowDownTrayIcon } from "@heroicons/react/24/outline";
import type { FC } from "react";

import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import Link from "~/components/ui/link";
import { StatusIndicator } from "~/components/ui/status-indicator";
import { cn } from "~/lib/cn";
import type { RouterOutputs } from "~/trpc/shared";
import { downloadAllConfigsForSite } from "~/utils";

interface ClientConfigProps {
  client: RouterOutputs["client"]["getAll"][0];
  defaultSite: RouterOutputs["site"]["getDefault"];
}

export const ClientItem: FC<React.PropsWithChildren<ClientConfigProps>> = ({ client, defaultSite }) => {
  const handleDownload = async (e: React.MouseEvent) => {
    e.preventDefault(); // Prevent link navigation
    e.stopPropagation();

    if (defaultSite && client.enabled) {
      await downloadAllConfigsForSite(client.id, defaultSite.id);
    }
  };

  return (
    <Link
      activeClassName=""
      className={cn(
        "group block h-full overflow-hidden rounded-lg border border-border bg-surface-1 shadow-sm transition-colors duration-150",
        "hover:border-border-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
      )}
      href={`/clients/${client.id}#${client.name}`}
    >
      <StatusIndicator type={client.enabled ? "active" : "inactive"} />

      <div className="flex h-full flex-col p-5">
        <div className="flex min-w-0 items-center gap-2">
          <h3 className={cn("truncate", { "text-ink-muted": !client.enabled })}>{client.name}</h3>
          {!client.enabled && <Badge variant="neutral">Disabled</Badge>}
        </div>
        <p className="mt-1 truncate text-caption text-ink-muted">
          {client.owner.name ?? client.owner.email ?? "Unknown owner"}
          {defaultSite && ` · Default site: ${defaultSite.name}`}
        </p>

        {client.enabled && defaultSite && (
          <div className="mt-4">
            <Button
              onClick={handleDownload}
              size="sm"
              title={`Download configs for site "${defaultSite.name}"`}
              variant="secondary"
            >
              <ArrowDownTrayIcon />
              Download config
            </Button>
          </div>
        )}
      </div>
    </Link>
  );
};
