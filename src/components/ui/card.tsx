import { cn } from "~/lib/cn";

interface CardProps {
  children: React.ReactNode;
  className?: string;
}

/** Surface-1 panel with a hairline border and the resting shadow. */
export const Card: React.FC<CardProps> = ({ children, className }) => {
  return <div className={cn("rounded-lg border border-border bg-surface-1 p-6 shadow-sm", className)}>{children}</div>;
};
