"use client";

import { type FC, type ReactNode, useId } from "react";

import { canSelfUpdate } from "~/lib/agent-version";
import { cn } from "~/lib/cn";
import { ROLLBACK_TIMEOUT_SECONDS } from "~/server/agent/protocol";
import type { RouterOutputs } from "~/trpc/shared";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { controlClassName } from "../ui/field-styles";
import { CopyableCommand } from "./CopyableCommand";

const AGENT_INSTALL_SCRIPT_URL =
  "https://github.com/lukasz-karolewski/wireguard-manager/releases/latest/download/install.sh";

/** Re-running the installer upgrades an existing agent in place, keeping its credential. */
export const AGENT_UPGRADE_COMMAND = `curl -fsSL ${AGENT_INSTALL_SCRIPT_URL} | sudo bash`;

/**
 * First install on an existing site: `--adopt` keeps the site's WireGuard key, so no other site needs a
 * redeploy. The installer assumes `wg0` unless told otherwise.
 */
export function agentInstallCommand(interfaceName: string) {
  const interfaceFlag = interfaceName === "wg0" ? "" : ` --interface ${interfaceName}`;
  return `${AGENT_UPGRADE_COMMAND} -s -- --adopt${interfaceFlag}`;
}

interface Props {
  /** Enrollment actions (re-enroll, rotate, revoke), shown last. */
  actions?: ReactNode;
  /** Turns automatic agent updates on or off; without it the setting is shown read-only. */
  onAutoUpdateChange?: (autoUpdate: boolean) => void;
  /** Saves a new rollback timeout (seconds); without it the timeout is shown read-only. */
  onRollbackTimeoutChange?: (seconds: number) => void;
  /** Asks the agent to update itself now; without it the button is not offered. */
  onUpdate?: () => void;
  status: NonNullable<RouterOutputs["agent"]["getStatus"]>;
  /** The automatic updates setting is being saved. */
  savingAutoUpdate?: boolean;
  /** An update request is being sent. */
  updating?: boolean;
}

/**
 * Everything about a site's agent that is rarely touched: how it updates itself, its rollback timeout and its
 * credential. Whether it is online and what it runs is on the page itself (SiteOverview).
 */
export const AgentSettings: FC<Props> = ({
  actions,
  onAutoUpdateChange,
  onRollbackTimeoutChange,
  onUpdate,
  savingAutoUpdate = false,
  status,
  updating = false,
}) => {
  const selfUpdating = canSelfUpdate(status.version);

  return (
    <div className="flex flex-col gap-6">
      <Group title="Updates">
        {selfUpdating ? (
          <label className="flex items-start gap-2 text-ink text-label">
            <Checkbox
              checked={status.autoUpdate}
              className="mt-0.5"
              disabled={!onAutoUpdateChange || savingAutoUpdate}
              onChange={(event) => onAutoUpdateChange?.(event.target.checked)}
            />
            <span>
              Update automatically
              <span className="block text-caption text-ink-muted">
                Installs new agent releases within hours of being published.
              </span>
            </span>
          </label>
        ) : null}
        {selfUpdating && onUpdate ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={!status.online || updating} onClick={onUpdate} size="sm" variant="secondary">
              Update now
            </Button>
            <span className="text-caption text-ink-muted">
              {status.online
                ? "Installs the newest agent release, if there is one."
                : "Available when the agent is online."}
            </span>
          </div>
        ) : null}
        <div className="flex flex-col gap-1.5">
          <span className="text-caption text-ink-muted">
            {selfUpdating
              ? "Or upgrade by hand (run on the site)"
              : "This agent can't update itself yet. Upgrade it once by hand (run on the site)"}
          </span>
          <CopyableCommand command={AGENT_UPGRADE_COMMAND} copyLabel="Copy upgrade command" />
        </div>
      </Group>
      <Group title="Rollback">
        <RollbackTimeoutForm onSave={onRollbackTimeoutChange} seconds={status.rollbackTimeoutSeconds} />
      </Group>
      {actions ? <Group title="Credential">{actions}</Group> : null}
    </div>
  );
};

const Group: FC<{ children: ReactNode; title: string }> = ({ children, title }) => (
  <section className="flex flex-col gap-3">
    <h3 className="font-semibold text-label">{title}</h3>
    {children}
  </section>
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
