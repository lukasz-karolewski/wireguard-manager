import type { FC, ReactNode } from "react";

import { cn } from "~/lib/cn";

type BadgeVariant = "accent" | "danger" | "neutral" | "success" | "warning";

interface BadgeProps {
  children: ReactNode;
  className?: string;
  size?: "md" | "sm";
  /**
   * Design-system variants are neutral, accent, success, warning and danger.
   * `default`, `disabled` and `error` are kept as aliases for accent, neutral and danger.
   */
  variant?: BadgeVariant | "default" | "disabled" | "error";
}

const aliases: Record<string, BadgeVariant> = { default: "accent", disabled: "neutral", error: "danger" };

export const Badge: FC<BadgeProps> = ({ children, className, size = "sm", variant = "neutral" }) => {
  const tone = aliases[variant] ?? (variant as BadgeVariant);

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 whitespace-nowrap rounded-full font-medium",
        {
          "bg-accent-soft text-accent": tone === "accent",
          "bg-danger/10 text-danger": tone === "danger",
          "bg-success/10 text-success": tone === "success",
          "bg-surface-2 text-ink-muted": tone === "neutral",
          "bg-warning/10 text-warning": tone === "warning",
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
