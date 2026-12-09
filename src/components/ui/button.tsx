import { cva, type VariantProps } from "class-variance-authority";
import type { ButtonHTMLAttributes, FC } from "react";

import { cn } from "~/lib/cn";

export const buttonVariants = cva(
  [
    "inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-md border border-transparent font-medium",
    "transition-colors duration-150",
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
    "disabled:pointer-events-none disabled:opacity-50",
    "[&_svg]:size-4 [&_svg]:shrink-0",
  ],
  {
    defaultVariants: {
      size: "default",
      variant: "default",
    },
    variants: {
      size: {
        default: "h-9 px-4 text-label",
        icon: "size-9",
        "icon-sm": "size-[30px]",
        inline: "h-auto p-0",
        lg: "h-10 px-5 text-label",
        sm: "h-[30px] px-3 text-caption",
      },
      variant: {
        /** Outlined in danger; use for destructive actions that still go through a confirmation. */
        danger: "border-danger/40 bg-surface-1 text-danger hover:bg-danger/10",
        /** Primary: accent fill. At most one per view. */
        default: "bg-accent text-accent-ink hover:bg-accent/90",
        /** Filled danger, used to confirm a destructive action. */
        destructive: "bg-danger text-surface-1 hover:bg-danger/90",
        ghost: "text-ink-muted hover:bg-surface-2 hover:text-ink",
        link: "h-auto px-0 text-accent underline-offset-4 hover:underline",
        outline: "border-border-strong bg-surface-1 text-ink hover:bg-surface-2",
        secondary: "border-border-strong bg-surface-1 text-ink hover:bg-surface-2",
      },
    },
  },
);

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  children?: React.ReactNode;
}

export const Button: FC<ButtonProps> = ({ children, className, size, variant, ...props }) => {
  return (
    <button className={cn(buttonVariants({ size, variant }), className)} {...props}>
      {children}
    </button>
  );
};
