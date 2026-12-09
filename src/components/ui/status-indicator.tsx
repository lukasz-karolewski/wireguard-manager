import type { FC } from "react";

import { cn } from "~/lib/cn";

interface StatusIndicatorProps {
  className?: string;
  type: "active" | "default" | "error" | "inactive";
}

/** The 3px strip across the top of a card. The card's text must state the same thing. */
export const StatusIndicator: FC<StatusIndicatorProps> = ({ className, type }) => {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "h-[3px] w-full",
        {
          "bg-accent": type === "active" || type === "default",
          "bg-border": type === "inactive",
          "bg-danger": type === "error",
        },
        className,
      )}
    />
  );
};
