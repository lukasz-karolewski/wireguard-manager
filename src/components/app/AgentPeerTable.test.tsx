import { render, screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import { AgentPeerTable } from "./AgentPeerTable";

const UNKNOWN_KEY = "UnknownPubKeyAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=";

describe("AgentPeerTable", () => {
  test("lists each peer with its last handshake and traffic", () => {
    render(
      <AgentPeerTable
        peers={[
          {
            endpoint: "203.0.113.7:51820",
            latestHandshake: new Date("2026-12-11T11:59:00Z"),
            name: "Cabin",
            publicKey: "CabinPubKeyAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
            rxBytes: 1_572_864,
            txBytes: 2048,
          },
          { endpoint: null, latestHandshake: null, name: null, publicKey: UNKNOWN_KEY, rxBytes: 0, txBytes: 0 },
        ]}
      />,
    );

    const [, cabin, unknown] = screen.getAllByRole("row");
    expect(within(cabin!).getByText("Cabin")).toBeInTheDocument();
    expect(within(cabin!).getByText("203.0.113.7:51820")).toBeInTheDocument();
    expect(within(cabin!).getByRole("time")).toHaveAttribute("datetime", "2026-12-11T11:59:00.000Z");
    expect(within(cabin!).getByText("1.5 MiB")).toBeInTheDocument();
    expect(within(cabin!).getByText("2.0 KiB")).toBeInTheDocument();

    // A key that no site or client owns is shown by its key.
    expect(within(unknown!).getByText(UNKNOWN_KEY)).toBeInTheDocument();
    expect(within(unknown!).getByText("Never")).toBeInTheDocument();
    expect(within(unknown!).getAllByText("0 B")).toHaveLength(2);
  });

  test("says when the agent has reported no peers", () => {
    render(<AgentPeerTable peers={[]} />);

    expect(screen.getByText(/no peers reported/i)).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});
