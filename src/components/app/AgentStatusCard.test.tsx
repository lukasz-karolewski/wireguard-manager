import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";

import type { RouterOutputs } from "~/trpc/shared";
import { AgentStatusCard } from "./AgentStatusCard";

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

describe("AgentStatusCard", () => {
  test("shows an online agent with its version and when it was last seen", () => {
    render(<AgentStatusCard status={reported} />);

    expect(screen.getByText("Online")).toBeInTheDocument();
    expect(screen.getByText("0.1.0")).toBeInTheDocument();
    const lastSeen = within(screen.getByText("Last seen").parentElement!).getByRole("time");
    expect(lastSeen).toHaveAttribute("datetime", "2026-12-11T11:59:00.000Z");
  });

  test("shows an offline agent that has never reported", () => {
    render(
      <AgentStatusCard status={{ ...reported, lastApply: null, lastSeenAt: null, online: false, version: null }} />,
    );

    expect(screen.getByText("Offline")).toBeInTheDocument();
    expect(within(screen.getByText("Last seen").parentElement!).getByText("Never")).toBeInTheDocument();
  });

  test("flags drift between the applied config and what is on disk", () => {
    const { rerender } = render(<AgentStatusCard status={reported} />);
    expect(screen.queryByText(/drift detected/i)).not.toBeInTheDocument();

    rerender(<AgentStatusCard status={{ ...reported, drift: true }} />);

    expect(screen.getByText(/drift detected/i)).toBeInTheDocument();
  });

  test("shows the error from a rolled-back apply", () => {
    render(
      <AgentStatusCard
        status={{
          ...reported,
          lastApply: { at: new Date("2026-12-11T11:00:00Z"), error: "wg-quick: bad endpoint", status: "rolled_back" },
        }}
      />,
    );

    expect(screen.getByText("Rolled back")).toBeInTheDocument();
    expect(screen.getByText("wg-quick: bad endpoint")).toBeInTheDocument();
  });

  test("copies the agent upgrade command", async () => {
    const user = userEvent.setup();
    render(<AgentStatusCard status={reported} />);

    expect(screen.getByText(UPGRADE_COMMAND)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /copy upgrade command/i }));

    await expect(navigator.clipboard.readText()).resolves.toBe(UPGRADE_COMMAND);
  });

  test("asks an online agent that can update itself to update now", async () => {
    const user = userEvent.setup();
    const onUpdate = vi.fn();
    render(<AgentStatusCard onUpdate={onUpdate} status={{ ...reported, version: "agent-v0.1.3" }} />);

    await user.click(screen.getByRole("button", { name: "Update now" }));

    expect(onUpdate).toHaveBeenCalledOnce();
  });

  test("shows whether the agent updates automatically and turns it on", async () => {
    const user = userEvent.setup();
    const onAutoUpdateChange = vi.fn();
    render(
      <AgentStatusCard onAutoUpdateChange={onAutoUpdateChange} status={{ ...reported, version: "agent-v0.1.3" }} />,
    );

    const checkbox = screen.getByRole("checkbox", { name: /update automatically/i });
    expect(checkbox).not.toBeChecked();
    await user.click(checkbox);

    expect(onAutoUpdateChange).toHaveBeenCalledWith(true);
  });

  test("can't ask an offline agent to update", () => {
    render(<AgentStatusCard onUpdate={vi.fn()} status={{ ...reported, online: false, version: "agent-v0.1.3" }} />);

    expect(screen.getByRole("button", { name: "Update now" })).toBeDisabled();
  });

  test("only offers the installer for an agent that is too old to update itself", () => {
    render(<AgentStatusCard onUpdate={vi.fn()} status={{ ...reported, version: "agent-v0.1.2" }} />);

    expect(screen.queryByRole("button", { name: "Update now" })).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(screen.getByText(/can't update itself yet/i)).toBeInTheDocument();
    expect(screen.getByText(UPGRADE_COMMAND)).toBeInTheDocument();
  });

  test("shows the agent's rollback timeout and saves a new one", async () => {
    const user = userEvent.setup();
    const onRollbackTimeoutChange = vi.fn();
    render(<AgentStatusCard onRollbackTimeoutChange={onRollbackTimeoutChange} status={reported} />);

    const input = screen.getByRole("spinbutton", { name: /rollback timeout/i });
    expect(input).toHaveValue(90);
    expect(screen.getByText(/next enroll or credential rotation/i)).toBeInTheDocument();

    await user.clear(input);
    await user.type(input, "180");
    await user.click(screen.getByRole("button", { name: /save rollback timeout/i }));

    expect(onRollbackTimeoutChange).toHaveBeenCalledWith(180);
  });
});
