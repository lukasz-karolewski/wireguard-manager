import { ChevronRightIcon } from "@heroicons/react/24/outline";
import type { FC, ReactNode } from "react";

import { cn } from "~/lib/cn";
import { cardClassName } from "./card";

interface DisclosureProps {
  children: ReactNode;
  className?: string;
  defaultOpen?: boolean;
  /** One line saying what is inside, readable without opening it. */
  description?: ReactNode;
  title: string;
}

/** A card that stays closed until asked for: for details that are needed rarely. */
export const Disclosure: FC<DisclosureProps> = ({ children, className, defaultOpen = false, description, title }) => (
  <details className={cn(cardClassName, "group", className)} open={defaultOpen}>
    <summary className="flex cursor-pointer list-none items-center gap-3 rounded-lg px-5 py-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden">
      <ChevronRightIcon
        aria-hidden="true"
        className="size-4 shrink-0 text-ink-muted transition-transform duration-150 group-open:rotate-90 motion-reduce:transition-none"
      />
      <span className="min-w-0">
        <span className="block font-semibold text-ink text-subheading">{title}</span>
        {description ? <span className="block text-ink-muted text-label">{description}</span> : null}
      </span>
    </summary>
    <div className="border-border border-t p-5">{children}</div>
  </details>
);
