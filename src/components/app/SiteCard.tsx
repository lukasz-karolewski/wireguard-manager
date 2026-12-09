import type { FC, ReactNode } from "react";

import Accordion from "~/components/ui/accordion";
import { Badge } from "~/components/ui/badge";
import { cardClassName } from "~/components/ui/card";
import { StatusIndicator } from "~/components/ui/status-indicator";
import { cn } from "~/lib/cn";

interface SiteCardProps {
  actions?: ReactNode;
  children?: ReactNode;
  isActive: boolean;
  isInitiallyOpen?: boolean;
  site: {
    endpointAddress: string;
    id: number;
    isDefault: boolean;
    name: string;
  };
}

export const SiteCard: FC<SiteCardProps> = ({ actions, children, isActive, isInitiallyOpen = false, site }) => {
  return (
    <div className={cn(cardClassName, "overflow-hidden")}>
      <StatusIndicator type={isActive ? (site.isDefault ? "default" : "active") : "inactive"} />

      <Accordion
        actions={actions}
        header={
          <div className="min-w-0">
            <div className="flex min-w-0 items-center gap-2">
              <h3 className={cn("truncate", { "text-ink-muted": !isActive })}>{site.name}</h3>
              {site.isDefault && <Badge variant="accent">Default</Badge>}
              {!isActive && <Badge variant="neutral">Not added</Badge>}
            </div>
            <p className="mt-0.5 truncate text-caption text-ink-muted">
              Endpoint <span className="font-mono">{site.endpointAddress}</span>
            </p>
          </div>
        }
        isInitiallyOpen={isInitiallyOpen}
      >
        {children}
      </Accordion>
    </div>
  );
};
