"use client";

import { type FC, type ReactNode, useId } from "react";
import { toast } from "react-hot-toast";

import { cn } from "~/lib/cn";
import { ROLLBACK_TIMEOUT_SECONDS } from "~/server/agent/protocol";
import type { RouterOutputs } from "~/trpc/shared";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Card } from "../ui/card";
import { controlClassName } from "../ui/field-styles";
import { StatusDot } from "../ui/status-dot";
import { Timestamp } from "../ui/timestamp";
import { ReleaseStatusBadge } from "./ReleaseStatusBadge";

/** Re-running the installer upgrades an existing agent in place, keeping its credential. */
export const AGENT_UPGRADE_COMMAND =
  "curl -fsSL https://github.com/lukasz-karolewski/wireguard-manager/releases/latest/download/install.sh | sudo bash";

interface Props {
  /** Saves a new rollback timeout (seconds); without it the timeout is shown read-only. */
  onRollbackTimeoutChange?: (seconds: number) => void;
  status: RouterOutputs["agent"]["getStatus"];
}

/**
 * Liveness, version, last apply outcome and drift of a site's agent, its rollback timeout, and the command to
 * upgrade it.
 */
export const AgentStatusCard: FC<Props> = ({ onRollbackTimeoutChange, status }) => {
  if (!status) {
    return (
      <Card>
        <h3 className="mb-1">Agent status</h3>
        <p className="text-label text-ink-muted">No agent has reported for this site yet.</p>
      </Card>
    );
  }

  return (
    <Card className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3>Agent status</h3>
        <span className="inline-flex items-center gap-1.5 text-label text-ink">
          <StatusDot color={status.online ? "success" : "neutral"} />
          {status.online ? "Online" : "Offline"}
        </span>
        {status.drift ? <Badge variant="warning">Drift detected</Badge> : null}
      </div>

      <dl className="grid gap-4 sm:grid-cols-3">
        <Item label="Last seen">
          <Timestamp fallback="Never" value={status.lastSeenAt} />
        </Item>
        <Item label="Version">
          <span className="font-mono">{status.version ?? "Unknown"}</span>
        </Item>
        <Item label="Last apply">
          {status.lastApply ? (
            <span className="inline-flex flex-wrap items-center gap-2">
              <ReleaseStatusBadge status={status.lastApply.status} />
              <Timestamp className="text-caption text-ink-muted" value={status.lastApply.at} />
            </span>
          ) : (
            "None yet"
          )}
        </Item>
      </dl>

      {status.lastApply?.error ? (
        <pre className="whitespace-pre-wrap rounded-md border border-danger/30 bg-danger/10 px-3 py-2 font-mono text-caption text-danger">
          {status.lastApply.error}
        </pre>
      ) : null}

      <RollbackTimeoutForm onSave={onRollbackTimeoutChange} seconds={status.rollbackTimeoutSeconds} />

      <div className="flex flex-col gap-1.5">
        <span className="text-caption text-ink-muted">Upgrade the agent (run on the site)</span>
        <div className="flex items-center gap-2">
          <code className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap rounded-md border border-border bg-surface-2 px-3 py-2 font-mono text-caption">
            {AGENT_UPGRADE_COMMAND}
          </code>
          <Button
            aria-label="Copy upgrade command"
            onClick={() => {
              void navigator.clipboard.writeText(AGENT_UPGRADE_COMMAND);
              toast.success("Copied to clipboard");
            }}
            size="sm"
            variant="ghost"
          >
            Copy
          </Button>
        </div>
      </div>
    </Card>
  );
};

const Item: FC<{ children: ReactNode; label: string }> = ({ children, label }) => (
  <div className="min-w-0">
    <dt className="text-caption text-ink-muted">{label}</dt>
    <dd className="mt-1 text-label text-ink">{children}</dd>
  </div>
);

const RollbackTimeoutForm: FC<{ onSave?: (seconds: number) => void; seconds: number }> = ({ onSave, seconds }) => {
  const id = useId();
  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        const value = new FormData(event.currentTarget).get("rollbackTimeoutSeconds");
        onSave?.(Number(value));
      }}
    >
      <label className="text-caption text-ink-muted" htmlFor={id}>
        Rollback timeout (seconds)
      </label>
      <div className="flex items-center gap-2">
        <input
          className={cn(controlClassName, "h-9 w-28 font-mono")}
          defaultValue={seconds}
          disabled={!onSave}
          id={id}
          key={seconds}
          max={ROLLBACK_TIMEOUT_SECONDS.max}
          min={ROLLBACK_TIMEOUT_SECONDS.min}
          name="rollbackTimeoutSeconds"
          required
          step={1}
          type="number"
        />
        {onSave ? (
          <Button aria-label="Save rollback timeout" size="sm" type="submit" variant="secondary">
            Save
          </Button>
        ) : null}
      </div>
      <span className="text-caption text-ink-muted">
        How long the agent waits to reconnect after an apply before rolling back. A change reaches the agent with its
        next enroll or credential rotation.
      </span>
    </form>
  );
};
