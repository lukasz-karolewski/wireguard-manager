import type { FC, ReactNode } from "react";

import { cardClassName } from "./card";
import { StatusDot } from "./status-dot";

export type FactTone = "danger" | "neutral" | "success" | "warning";

/** The few facts to know about something at a glance, side by side. Holds `Fact`s. */
export const FactStrip: FC<{ children: ReactNode }> = ({ children }) => (
  <dl className={`${cardClassName} grid divide-y divide-border sm:grid-cols-3 sm:divide-x sm:divide-y-0`}>
    {children}
  </dl>
);

interface FactProps {
  detail: ReactNode;
  label: string;
  tone?: FactTone;
  value: ReactNode;
}

export const Fact: FC<FactProps> = ({ detail, label, tone, value }) => (
  <div className="min-w-0 px-5 py-4">
    <dt className="text-caption text-ink-muted">{label}</dt>
    <dd className="mt-1">
      <span className="flex items-center gap-2 font-semibold text-ink text-subheading">
        {tone ? <StatusDot color={tone} /> : null}
        <span className="min-w-0 truncate">{value}</span>
      </span>
      <span className="mt-0.5 block text-caption text-ink-muted">{detail}</span>
    </dd>
  </div>
);
