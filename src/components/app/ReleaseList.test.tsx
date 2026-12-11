import { render, screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import { ReleaseList } from "./ReleaseList";

describe("ReleaseList", () => {
  test("shows each release's outcome, when it applied and why it failed", () => {
    render(
      <ReleaseList
        releases={[
          {
            appliedAt: null,
            createdAt: new Date("2026-12-11T11:00:00Z"),
            createdBy: "Alice",
            error: "wg-quick: line 7: bad endpoint",
            hash: "b".repeat(64),
            id: 42,
            status: "rolled_back",
          },
          {
            appliedAt: new Date("2026-12-10T10:01:00Z"),
            createdAt: new Date("2026-12-10T10:00:00Z"),
            createdBy: "Bob",
            error: null,
            hash: "a".repeat(64),
            id: 41,
            status: "applied",
          },
          {
            appliedAt: null,
            createdAt: new Date("2026-12-09T09:00:00Z"),
            createdBy: "Bob",
            error: null,
            hash: "c".repeat(64),
            id: 40,
            status: "pending",
          },
        ]}
      />,
    );

    const [rolledBack, applied, pending] = screen.getAllByRole("listitem");
    expect(within(rolledBack!).getByText("#42")).toBeInTheDocument();
    expect(within(rolledBack!).getByText("Rolled back")).toBeInTheDocument();
    expect(within(rolledBack!).getByText("wg-quick: line 7: bad endpoint")).toBeInTheDocument();
    expect(within(rolledBack!).getByText(/alice/i)).toBeInTheDocument();

    expect(within(applied!).getByText("Applied")).toBeInTheDocument();
    expect(
      within(applied!)
        .getAllByRole("time")
        .map((t) => t.getAttribute("datetime")),
    ).toContain("2026-12-10T10:01:00.000Z");

    expect(within(pending!).getByText("Pending")).toBeInTheDocument();
  });

  test("says when the site has never been deployed", () => {
    render(<ReleaseList releases={[]} />);

    expect(screen.getByText(/no releases yet/i)).toBeInTheDocument();
  });
});
