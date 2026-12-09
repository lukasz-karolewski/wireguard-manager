import type { FC, ReactNode } from "react";

interface SignInPanelProps {
  children?: ReactNode;
  description: ReactNode;
}

/** Centred panel for the public sign-in and sign-out screens: wordmark, one line, one action. */
export const SignInPanel: FC<SignInPanelProps> = ({ children, description }) => (
  <div className="rounded-lg border border-border bg-surface-1 p-8 text-center shadow-sm">
    <p className="text-subheading font-semibold tracking-tight text-ink">WireGuard Manager</p>
    <div className="mt-1.5 text-label text-ink-muted">{description}</div>
    {children && <div className="mt-6">{children}</div>}
  </div>
);
