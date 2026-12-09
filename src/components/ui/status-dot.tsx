import type { FC } from "react";

import { cn } from "~/lib/cn";

interface StatusDotProps {
  className?: string;
  color: keyof typeof tones;
  size?: "lg" | "md" | "sm";
}

const tones = {
  danger: "bg-danger",
  neutral: "bg-neutral-dot",
  success: "bg-success",
  warning: "bg-warning",
};

/** An 8px status dot. Always place a text label beside it. */
export const StatusDot: FC<StatusDotProps> = ({ className, color, size = "md" }) => {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-block shrink-0 rounded-full",
        tones[color],
        { "size-1.5": size === "sm", "size-2": size === "md", "size-2.5": size === "lg" },
        className,
      )}
    />
  );
};
