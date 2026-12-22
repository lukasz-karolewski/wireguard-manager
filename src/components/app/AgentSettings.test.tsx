import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";

import type { RouterOutputs } from "~/trpc/shared";
import { AgentSettings } from "./AgentSettings";

type AgentStatus = NonNullable<RouterOutputs["agent"]["getStatus"]>;

const UPGRADE_COMMAND =
  "curl -fsSL https://github.com/lukasz-karolewski/wireguard-manager/releases/latest/download/install.sh | sudo bash";

const reported: AgentStatus = {
  appliedReleaseId: 41,
  autoUpdate: false,
  drift: false,
  enrolledAt: new Date("2026-12-01T00:00:00Z"),
  lastApply: { at: new Date("2026-12-11T11:00:00Z"), error: null, status: "applied" },
  lastSeenAt: new Date("2026-12-11T11:59:00Z"),
  online: true,
  peers: [],
  revokedAt: null,
  rollbackTimeoutSeconds: 90,
  version: "0.1.0",
};

describe("AgentSettings", () => {
  test("copies the agent upgrade command", async () => {
    const user = userEvent.setup();
    render(<AgentSettings status={reported} />);

    expect(screen.getByText(UPGRADE_COMMAND)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /copy upgrade command/i }));

    await expect(navigator.clipboard.readText()).resolves.toBe(UPGRADE_COMMAND);
  });

  test("asks an online agent that can update itself to update now", async () => {
    const user = userEvent.setup();
    const onUpdate = vi.fn();
    render(<AgentSettings onUpdate={onUpdate} status={{ ...reported, version: "agent-v0.1.3" }} />);

    await user.click(screen.getByRole("button", { name: "Update now" }));

    expect(onUpdate).toHaveBeenCalledOnce();
  });

  test("shows whether the agent updates automatically and turns it on", async () => {
    const user = userEvent.setup();
    const onAutoUpdateChange = vi.fn();
    render(<AgentSettings onAutoUpdateChange={onAutoUpdateChange} status={{ ...reported, version: "agent-v0.1.3" }} />);

    const checkbox = screen.getByRole("checkbox", { name: /update automatically/i });
    expect(checkbox).not.toBeChecked();
    await user.click(checkbox);

    expect(onAutoUpdateChange).toHaveBeenCalledWith(true);
  });

  test("can't ask an offline agent to update", () => {
    render(<AgentSettings onUpdate={vi.fn()} status={{ ...reported, online: false, version: "agent-v0.1.3" }} />);

    expect(screen.getByRole("button", { name: "Update now" })).toBeDisabled();
  });

  test("only offers the installer for an agent that is too old to update itself", () => {
    render(<AgentSettings onUpdate={vi.fn()} status={{ ...reported, version: "agent-v0.1.2" }} />);

    expect(screen.queryByRole("button", { name: "Update now" })).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.getByText(/can't update itself yet/i)).toBeInTheDocument();
    expect(screen.getByText(UPGRADE_COMMAND)).toBeInTheDocument();
  });

  test("shows the agent's rollback timeout and saves a new one", async () => {
    const user = userEvent.setup();
    const onRollbackTimeoutChange = vi.fn();
    render(<AgentSettings onRollbackTimeoutChange={onRollbackTimeoutChange} status={reported} />);

    const input = screen.getByRole("spinbutton", { name: /rollback timeout/i });
    expect(input).toHaveValue(90);
    expect(screen.getByText(/next enroll or credential rotation/i)).toBeInTheDocument();

    await user.clear(input);
    await user.type(input, "180");
    await user.click(screen.getByRole("button", { name: /save rollback timeout/i }));

    expect(onRollbackTimeoutChange).toHaveBeenCalledWith(180);
  });

  test("offers the enrollment actions it is given", () => {
    render(<AgentSettings actions={<button type="button">Revoke</button>} status={reported} />);

    expect(screen.getByRole("button", { name: "Revoke" })).toBeInTheDocument();
  });
});
