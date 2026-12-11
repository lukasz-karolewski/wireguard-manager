import type { FC } from "react";

import type { RouterOutputs } from "~/trpc/shared";

import { Badge } from "../ui/badge";
import { interactiveCardClassName } from "../ui/card";
import Link from "../ui/link";
import { StatusDot } from "../ui/status-dot";
import { StatusIndicator } from "../ui/status-indicator";

interface SiteConfigProps {
  site: RouterOutputs["site"]["getAll"][number];
}
export const SiteItem: FC<SiteConfigProps> = ({ site }) => {
  const status: { label: string; tone: "neutral" | "success" | "warning" } =
    site.needsUpdate === undefined
      ? { label: "Status unknown", tone: "neutral" }
      : site.needsUpdate
        ? { label: "Config changed since last release", tone: "warning" }
        : { label: "Deployed", tone: "success" };

  return (
    <Link activeClassName="" className={interactiveCardClassName} href={`/sites/${site.id}#${site.name}`}>
      <StatusIndicator type={site.isDefault ? "default" : "active"} />

      <div className="p-5">
        <div className="mb-3 flex min-w-0 items-center gap-2">
          <h3 className="truncate">{site.name}</h3>
          {site.isDefault && <Badge variant="accent">Default</Badge>}
          {site.needsUpdate && <Badge variant="warning">Needs redeploy</Badge>}
        </div>

        <dl className="mb-4 grid grid-cols-[72px_minmax(0,1fr)] gap-x-2 gap-y-1.5 text-label">
          <dt className="text-ink-muted">Endpoint</dt>
          <dd className="truncate font-mono text-caption leading-5">{site.endpointAddress}</dd>
          <dt className="text-ink-muted">Network</dt>
          <dd className="truncate font-mono text-caption leading-5">{site.assignedNetwork}</dd>
          <dt className="text-ink-muted">Interface</dt>
          <dd className="truncate font-mono text-caption leading-5">{site.interfaceName}</dd>
        </dl>

        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2 text-label text-ink-muted">
            <StatusDot color={status.tone} />
            <span className="truncate">{status.label}</span>
          </div>
        </div>
      </div>
    </Link>
  );
};
