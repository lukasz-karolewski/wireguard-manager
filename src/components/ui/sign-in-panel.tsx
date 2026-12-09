import type { FC, ReactNode } from "react";

import { cn } from "~/lib/cn";

import { cardClassName } from "./card";

interface SignInPanelProps {
  children?: ReactNode;
  description: ReactNode;
}

/** Centred panel for the public sign-in and sign-out screens: wordmark, one line, one action. */
export const SignInPanel: FC<SignInPanelProps> = ({ children, description }) => (
  <div className={cn(cardClassName, "p-8 text-center")}>
    <h1 className="text-subheading font-semibold tracking-tight text-ink">WireGuard Manager</h1>
    <div className="mt-1.5 text-label text-ink-muted">{description}</div>
    {children && <div className="mt-6">{children}</div>}
  </div>
);
