import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import type { SitePeer } from "~/lib/site-peers";
import type { RouterOutputs } from "~/trpc/shared";
import { SiteOverview } from "./SiteOverview";

type AgentStatus = NonNullable<RouterOutputs["agent"]["getStatus"]>;
type Release = RouterOutputs["agent"]["getReleases"][number];

const online: AgentStatus = {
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
const release = { id: 41, status: "applied" } as Release;
const peer = (kind: SitePeer["kind"], state: SitePeer["state"], key: string) => ({ key, kind, state }) as SitePeer;

function renderOverview(
  props: { latestRelease?: Release; needsDeploy?: boolean; peers?: SitePeer[]; status?: Partial<AgentStatus> } = {},
) {
  render(
    <SiteOverview
      latestRelease={props.latestRelease ?? release}
      needsDeploy={props.needsDeploy ?? false}
      peers={props.peers ?? []}
      status={{ ...online, ...props.status }}
    />,
  );
}

/** The value and detail shown under a fact's label. */
const fact = (label: string) => screen.getByText(label, { selector: "dt" }).nextElementSibling!;

describe("SiteOverview", () => {
  test("shows an online agent and its version", () => {
    renderOverview();

    expect(fact("Agent")).toHaveTextContent("Online");
    expect(fact("Agent")).toHaveTextContent("0.1.0");
    expect(fact("Agent")).not.toHaveTextContent("Last seen");
  });

  test("says when an offline agent was last seen", () => {
    renderOverview({ status: { online: false } });

    expect(fact("Agent")).toHaveTextContent("Offline");
    expect(fact("Agent").querySelector("time")).toHaveAttribute("datetime", "2026-12-11T11:59:00.000Z");
  });

  test("shows which release the site runs and when it was applied", () => {
    renderOverview();

    expect(fact("Config")).toHaveTextContent("Up to date");
    expect(fact("Config")).toHaveTextContent("Running release #41, applied");
    expect(fact("Config").querySelector("time")).toHaveAttribute("datetime", "2026-12-11T11:00:00.000Z");
  });

  test("says when no release has been applied", () => {
    renderOverview({ status: { appliedReleaseId: null, lastApply: null } });

    expect(fact("Config")).toHaveTextContent("No release applied yet");
  });

  test.each([
    ["Last deploy failed", { latestRelease: { ...release, status: "failed" as const } }],
    ["Last deploy rolled back", { latestRelease: { ...release, status: "rolled_back" as const } }],
    ["Changes to deploy", { needsDeploy: true }],
    ["Applying…", { latestRelease: { ...release, status: "pending" as const } }],
    ["Waiting for the agent", { latestRelease: { ...release, status: "pending" as const }, status: { online: false } }],
    ["Edited on the site", { status: { drift: true } }],
  ])("reports the config as %s", (label, props) => {
    renderOverview(props);

    expect(fact("Config")).toHaveTextContent(label);
  });

  test("counts active sites and clients out of the configured peers", () => {
    renderOverview({
      peers: [
        peer("site", "active", "a"),
        peer("client", "active", "b"),
        peer("client", "idle", "c"),
        peer("other", "removed", "d"),
      ],
    });

    expect(fact("Active peers")).toHaveTextContent("2 of 3");
    expect(fact("Active peers")).toHaveTextContent("1 site, 1 client");
  });

  test("doesn't claim a peer count while the agent is offline", () => {
    renderOverview({ peers: [peer("client", "idle", "a")], status: { online: false } });

    expect(fact("Active peers")).toHaveTextContent("Unknown while the agent is offline");
    expect(fact("Active peers")).not.toHaveTextContent("of 1");
  });
});
