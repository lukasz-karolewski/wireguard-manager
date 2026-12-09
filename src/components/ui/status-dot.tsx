import type { FC } from "react";

import { cn } from "~/lib/cn";

type DotTone = "danger" | "neutral" | "success" | "warning";

interface StatusDotProps {
  className?: string;
  /** Legacy colour names map onto the design system's status tones. */
  color: "amber" | "blue" | "gray" | "green" | "purple" | "red" | DotTone;
  size?: "lg" | "md" | "sm";
}

const tones: Record<StatusDotProps["color"], string> = {
  amber: "bg-warning",
  blue: "bg-accent",
  danger: "bg-danger",
  gray: "bg-neutral-dot",
  green: "bg-success",
  neutral: "bg-neutral-dot",
  purple: "bg-accent",
  red: "bg-danger",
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
