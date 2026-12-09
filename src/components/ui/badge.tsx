import type { FC, ReactNode } from "react";

import { cn } from "~/lib/cn";

interface BadgeProps {
  children: ReactNode;
  className?: string;
  size?: "md" | "sm";
  variant?: keyof typeof variants;
}

const variants = {
  accent: "bg-accent-soft text-accent",
  danger: "bg-danger/10 text-danger",
  neutral: "bg-surface-2 text-ink-muted",
  success: "bg-success/10 text-success",
  warning: "bg-warning/10 text-warning",
};

export const Badge: FC<BadgeProps> = ({ children, className, size = "sm", variant = "neutral" }) => {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full font-medium",
        variants[variant],
        {
          "px-2 py-0.5 text-caption": size === "sm",
          "px-2.5 py-1 text-label": size === "md",
        },
        className,
      )}
    >
      {children}
    </span>
  );
};
