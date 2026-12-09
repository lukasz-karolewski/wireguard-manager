import type { FC, ReactNode } from "react";

import { cn } from "~/lib/cn";

interface EmptyStateProps {
  action?: ReactNode;
  className?: string;
  description: ReactNode;
  icon?: ReactNode;
  title: string;
}

/** What a list shows when it has no items: icon, short title, one sentence, and the action that fills it. */
export const EmptyState: FC<EmptyStateProps> = ({ action, className, description, icon, title }) => (
  <div
    className={cn(
      "mx-auto flex max-w-md flex-col items-center rounded-lg border border-dashed border-border-strong bg-surface-1 px-8 py-10 text-center",
      className,
    )}
  >
    {icon && (
      <div className="mb-3 flex size-10 items-center justify-center rounded-md bg-surface-2 text-ink-muted [&_svg]:size-5">
        {icon}
      </div>
    )}
    <h3 className="text-subheading font-semibold">{title}</h3>
    <p className="mt-1 text-label text-ink-muted">{description}</p>
    {action && <div className="mt-5">{action}</div>}
  </div>
);
