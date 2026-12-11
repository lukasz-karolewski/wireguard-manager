import { render, screen } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

import type { RouterOutputs } from "~/trpc/shared";
import { SiteDetail } from "./SiteDetail";

vi.mock("next/navigation", () => ({ usePathname: () => "/sites/1", useRouter: () => ({ refresh: vi.fn() }) }));
const getStatusQuery = vi.hoisted(() =>
  vi.fn((_input: unknown, options: { initialData: unknown; refetchInterval?: number }) => ({
    data: options.initialData,
  })),
);
vi.mock("~/trpc/react", () => {
  const useMutation = () => ({ isPending: false, mutate: vi.fn() });
  return {
    api: {
      agent: {
        getStatus: { useQuery: getStatusQuery },
        revoke: { useMutation },
        setRollbackTimeout: { useMutation },
      },
      site: { deploy: { useMutation }, setAsDefault: { useMutation } },
    },
  };
});

const data = {
  config: "[Interface]\n",
  deployedConfig: "[Interface]\n",
  site: {
    configChanged: false,
    endpointAddress: "hub.example.com:51820",
    id: 1,
    isDefault: true,
    name: "Hub",
    needsDeploy: false,
  },
} as RouterOutputs["site"]["get"];

const status: RouterOutputs["agent"]["getStatus"] = {
  appliedReleaseId: 41,
  drift: false,
  enrolledAt: new Date("2026-12-01T00:00:00Z"),
  lastApply: { at: new Date("2026-12-11T11:00:00Z"), error: null, status: "applied" },
  lastSeenAt: new Date("2026-12-11T11:59:00Z"),
  online: true,
  peers: [
    {
      endpoint: null,
      latestHandshake: null,
      name: "Laptop",
      publicKey: "LaptopPubKeyAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
      rxBytes: 0,
      txBytes: 0,
    },
  ],
  revokedAt: null,
  rollbackTimeoutSeconds: 90,
  version: "0.1.0",
};

const releases: RouterOutputs["agent"]["getReleases"] = [
  {
    appliedAt: new Date("2026-12-11T11:00:00Z"),
    createdAt: new Date("2026-12-11T10:59:00Z"),
    createdBy: "Alice",
    error: null,
    hash: "a".repeat(64),
    id: 41,
    status: "applied",
  },
];

function renderDetail(overrides: { configChanged?: boolean; needsDeploy?: boolean } = {}) {
  return render(
    <SiteDetail
      agentEndpointSet={true}
      agentStatus={status}
      data={{ ...data, site: { ...data.site, ...overrides } }}
      enrollment={null}
      releases={releases}
    />,
  );
}

describe("SiteDetail", () => {
  test("flags pending config changes as needing a redeploy", () => {
    renderDetail({ configChanged: true, needsDeploy: true });

    expect(screen.getByText("Needs redeploy")).toBeInTheDocument();
    expect(screen.queryByText("Up to date")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /deploy/i })).toBeEnabled();
  });

  test("lets a failed release of an unchanged config be deployed again", () => {
    renderDetail({ configChanged: false, needsDeploy: true });

    expect(screen.getByText("Needs redeploy")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /deploy/i })).toBeEnabled();
  });

  test("shows the site as up to date when nothing changed since the last release", () => {
    renderDetail();

    expect(screen.getByText("Up to date")).toBeInTheDocument();
    expect(screen.queryByText("Needs redeploy")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /deploy/i })).toBeDisabled();
  });

  test("shows the agent's status, its peers and the site's releases", () => {
    renderDetail();

    expect(screen.getByText("Online")).toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "Laptop" })).toBeInTheDocument();
    expect(screen.getByText("#41")).toBeInTheDocument();
  });

  test("keeps polling the agent's status so it shows online promptly", () => {
    getStatusQuery.mockImplementationOnce(() => ({ data: { ...status!, online: false } }));

    renderDetail();

    expect(screen.getByText("Offline")).toBeInTheDocument();
    expect(getStatusQuery).toHaveBeenCalledWith(
      { siteId: 1 },
      expect.objectContaining({ initialData: status, refetchInterval: expect.any(Number) }),
    );
    const { refetchInterval } = getStatusQuery.mock.calls.at(-1)![1] as { refetchInterval: number };
    expect(refetchInterval).toBeLessThanOrEqual(10_000);
  });
});
