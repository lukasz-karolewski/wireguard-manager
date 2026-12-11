"use client";

import NextLink from "next/link";
import { type FC, type ReactNode, useId } from "react";

import { cn } from "~/lib/cn";
import { Card } from "../ui/card";
import { AgentCredentialActions, EnrollAgentButton } from "./AgentEnrollmentControls";
import { agentInstallCommand } from "./AgentStatusCard";
import { CopyableCommand } from "./CopyableCommand";

interface Props {
  /** Enrollment is blocked until the Agent endpoint is set in Settings. */
  agentEndpointSet: boolean;
  /** The site holds an active credential, so the agent only has to run its bundle and connect. */
  enrolled: boolean;
  interfaceName: string;
  siteId: number;
  siteName: string;
}

type StepState = "current" | "done" | "upcoming";

/**
 * Walks a site without a reporting agent through setup: install the agent, enroll it, run the bundle.
 * Once enrolled, the first two steps show as done and the card waits for the agent to connect.
 */
export const AgentSetupCard: FC<Props> = ({ agentEndpointSet, enrolled, interfaceName, siteId, siteName }) => {
  const headingId = useId();

  return (
    <section aria-labelledby={headingId}>
      <Card className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center gap-2">
          <h3 id={headingId}>Set up the agent</h3>
          {enrolled ? (
            <div className="ml-auto">
              <AgentCredentialActions agentEndpointSet={agentEndpointSet} siteId={siteId} siteName={siteName} />
            </div>
          ) : null}
        </div>

        {agentEndpointSet ? null : (
          <p className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-label text-ink">
            Set the{" "}
            <NextLink className="text-accent underline-offset-4 hover:underline" href="/global-settings">
              Agent endpoint
            </NextLink>{" "}
            in Settings before enrolling an agent.
          </p>
        )}

        <ol className="flex flex-col gap-4">
          <Step number={1} state={enrolled ? "done" : "current"} title="Install the agent on the site">
            <CopyableCommand command={agentInstallCommand(interfaceName)} copyLabel="Copy install command" />
            <p className="text-caption text-ink-muted">
              <code className="font-mono">--adopt</code> keeps the site&apos;s existing WireGuard key, so no other site
              needs redeploying; omit it for a brand-new site. The installer prints the site&apos;s public key.
            </p>
          </Step>
          <Step number={2} state={enrolled ? "done" : "upcoming"} title="Enroll the agent">
            <p className="text-caption text-ink-muted">Paste the public key the installer printed.</p>
            {enrolled ? null : (
              <div>
                <EnrollAgentButton disabled={!agentEndpointSet} siteId={siteId} siteName={siteName} />
              </div>
            )}
          </Step>
          <Step number={3} state={enrolled ? "current" : "upcoming"} title="Apply the bundle on the site">
            <p className="text-caption text-ink-muted">
              Run the <code className="font-mono">sudo wg-agent enroll &lt;bundle&gt;</code> command the enroll dialog
              shows. The site turns Online when the agent connects.
            </p>
            {enrolled ? <p className="text-label text-ink">Waiting for the agent to connect…</p> : null}
          </Step>
        </ol>
      </Card>
    </section>
  );
};

const Step: FC<{ children: ReactNode; number: number; state: StepState; title: string }> = ({
  children,
  number,
  state,
  title,
}) => (
  <li aria-current={state === "current" ? "step" : undefined} className="flex gap-3">
    <span
      aria-hidden="true"
      className={cn(
        "flex size-6 shrink-0 items-center justify-center rounded-full font-medium text-caption",
        state === "done" && "bg-success/10 text-success",
        state === "current" && "bg-accent text-accent-ink",
        state === "upcoming" && "bg-surface-2 text-ink-muted",
      )}
    >
      {state === "done" ? "✓" : number}
    </span>
    <div className="flex min-w-0 flex-1 flex-col gap-2">
      <span className={cn("text-label font-medium", state === "upcoming" ? "text-ink-muted" : "text-ink")}>
        {title}
        {state === "done" ? <span className="sr-only"> (done)</span> : null}
      </span>
      {children}
    </div>
  </li>
);
