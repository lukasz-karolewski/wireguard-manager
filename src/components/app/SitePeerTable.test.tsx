import { render, screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import type { SitePeer } from "~/lib/site-peers";
import { SitePeerTable } from "./SitePeerTable";

const laptop: SitePeer = {
  address: "172.16.1.2",
  enabled: true,
  endpoint: "203.0.113.7:51820",
  href: "/clients/7",
  key: "client-7",
  kind: "client",
  latestHandshake: new Date("2026-12-11T11:59:00Z"),
  name: "Laptop",
  rxBytes: 1_572_864,
  state: "active",
  txBytes: 2048,
};
const cabin: SitePeer = {
  ...laptop,
  address: "172.16.2.0/24",
  endpoint: null,
  href: "/sites/2",
  key: "site-2",
  kind: "site",
  latestHandshake: null,
  name: "Cabin",
  rxBytes: 0,
  state: "never",
  txBytes: 0,
};

const rowOf = (name: string) => screen.getByText(name).closest("tr")!;

describe("SitePeerTable", () => {
  test("shows a connected peer's address, origin and traffic, linking to it", () => {
    render(<SitePeerTable monitored={true} peers={[laptop]} />);

    const row = within(rowOf("Laptop"));
    expect(row.getByRole("link", { name: "Laptop" })).toHaveAttribute("href", "/clients/7");
    expect(row.getByText("172.16.1.2")).toBeInTheDocument();
    expect(row.getByText("Active")).toBeInTheDocument();
    expect(row.getByText("203.0.113.7:51820")).toBeInTheDocument();
    expect(row.getByText("1.5 MiB / 2.0 KiB")).toBeInTheDocument();
  });

  test("shows when a quiet peer was last active", () => {
    render(<SitePeerTable monitored={true} peers={[{ ...laptop, state: "idle" }]} />);

    expect(screen.getByText(/last active/i)).toBeInTheDocument();
    expect(screen.getByRole("time")).toHaveAttribute("datetime", "2026-12-11T11:59:00.000Z");
  });

  test.each([
    ["never", "Never connected"],
    ["no_key", "Agent not set up"],
    ["not_deployed", "Not deployed yet"],
    ["removed", "Still on the site"],
    ["unknown", "No data yet"],
  ] as const)("describes a %s peer", (state, label) => {
    render(<SitePeerTable monitored={true} peers={[{ ...cabin, state }]} />);

    expect(within(rowOf("Cabin")).getByText(label)).toBeInTheDocument();
  });

  test("groups sites before clients and leftover peers, with a count each", () => {
    const stray: SitePeer = { ...laptop, href: null, key: "k", kind: "other", name: "Stray", state: "removed" };
    render(<SitePeerTable monitored={true} peers={[laptop, stray, cabin]} />);

    const groups = screen.getAllByRole("rowheader");
    expect(groups.map((group) => group.textContent)).toEqual(["Sites (1)", "Clients (1)", "No longer configured (1)"]);
  });

  test("flags a disabled client", () => {
    render(<SitePeerTable monitored={true} peers={[{ ...laptop, enabled: false }]} />);

    expect(within(rowOf("Laptop")).getByText("Disabled")).toBeInTheDocument();
  });

  test("shows only names and addresses for an unmonitored site", () => {
    render(<SitePeerTable monitored={false} peers={[laptop]} />);

    expect(screen.getAllByRole("columnheader").map((header) => header.textContent)).toEqual(["Name", "Tunnel address"]);
    expect(screen.queryByText("Active")).not.toBeInTheDocument();
    expect(screen.queryByText("203.0.113.7:51820")).not.toBeInTheDocument();
  });

  test("says when nothing is linked to the site", () => {
    render(<SitePeerTable monitored={true} peers={[]} />);

    expect(screen.getByText(/no other sites or clients/i)).toBeInTheDocument();
    expect(screen.queryByRole("table")).not.toBeInTheDocument();
  });
});
