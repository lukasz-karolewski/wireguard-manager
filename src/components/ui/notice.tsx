import { type FC, type ReactNode, useId } from "react";

import { cn } from "~/lib/cn";

interface NoticeProps {
  action?: ReactNode;
  children?: ReactNode;
  title: string;
  tone: "danger" | "warning";
}

const tones = {
  danger: "border-danger/30 bg-danger/5",
  warning: "border-warning/40 bg-warning/5",
};

/** Something on the page that needs a decision: what happened, and the action that resolves it. */
export const Notice: FC<NoticeProps> = ({ action, children, title, tone }) => {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className={cn("flex flex-col gap-3 rounded-lg border p-5", tones[tone])}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id={titleId}>{title}</h2>
        {action}
      </div>
      {children ? <div className="flex flex-col gap-3 text-ink text-label">{children}</div> : null}
    </section>
  );
};
