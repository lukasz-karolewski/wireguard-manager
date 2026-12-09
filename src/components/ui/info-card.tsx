import type { FC, ReactNode } from "react";

import { cn } from "~/lib/cn";

interface InfoCardProps {
  className?: string;
  items: InfoItem[];
  tone?: "danger" | "default";
}

interface InfoItem {
  label: string;
  value: ReactNode | string;
}

export const InfoCard: FC<InfoCardProps> = ({ className, items, tone = "default" }) => {
  return (
    <div
      className={cn(
        "rounded-lg border p-5",
        tone === "danger" ? "border-danger/30 bg-danger/10" : "border-border bg-surface-1 shadow-sm",
        className,
      )}
    >
      <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((item) => (
          <div className="min-w-0" key={item.label}>
            <dt className={cn("text-caption", tone === "danger" ? "font-medium text-danger" : "text-ink-muted")}>
              {item.label}
            </dt>
            <dd className={cn("mt-1 text-label", tone === "danger" ? "text-danger" : "text-ink")}>{item.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
};
