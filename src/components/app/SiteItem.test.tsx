import { render, screen } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

import type { RouterOutputs } from "~/trpc/shared";
import { SiteItem } from "./SiteItem";

vi.mock("next/navigation", () => ({ usePathname: () => "/sites" }));

type Site = RouterOutputs["site"]["getAll"][number];

const site = {
  assignedNetwork: "10.13.1.0/24",
  endpointAddress: "hub.example.com:51820",
  id: 1,
  interfaceName: "wg0",
  isDefault: false,
  name: "Hub",
  needsUpdate: false,
} as Site;

describe("SiteItem", () => {
  test("flags a site whose config changed since its last release as needing a redeploy", () => {
    render(<SiteItem site={{ ...site, needsUpdate: true }} />);

    expect(screen.getByText("Needs redeploy")).toBeInTheDocument();
  });

  test("does not flag a site that is up to date or whose status is unknown", () => {
    const { rerender } = render(<SiteItem site={site} />);
    expect(screen.queryByText("Needs redeploy")).not.toBeInTheDocument();

    rerender(<SiteItem site={{ ...site, needsUpdate: undefined }} />);
    expect(screen.queryByText("Needs redeploy")).not.toBeInTheDocument();
  });
});
