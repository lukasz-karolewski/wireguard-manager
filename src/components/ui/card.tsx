import { cn } from "~/lib/cn";

interface CardProps {
  children: React.ReactNode;
  className?: string;
}

/** Surface-1 panel with a hairline border and the resting shadow. */
export const cardClassName = "rounded-lg border border-border bg-surface-1 shadow-sm";

/** A card that is itself a link: the border darkens on hover and it shows the focus ring. */
export const interactiveCardClassName = cn(
  cardClassName,
  "block overflow-hidden transition-colors duration-150",
  "hover:border-border-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
);

export const Card: React.FC<CardProps> = ({ children, className }) => {
  return <div className={cn(cardClassName, "p-6", className)}>{children}</div>;
};
