import NiceModal from "@ebay/nice-modal-react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, test, vi } from "vitest";

import type { RouterOutputs } from "~/trpc/shared";
import { SiteDetail } from "./SiteDetail";

const refresh = vi.hoisted(() => vi.fn());
const deploy = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ usePathname: () => "/sites/1", useRouter: () => ({ refresh }) }));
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
        requestUpdate: { useMutation },
        revoke: { useMutation },
        setAutoUpdate: { useMutation },
        setRollbackTimeout: { useMutation },
      },
      site: {
        deploy: { useMutation: () => ({ isPending: false, mutate: deploy }) },
        setAsDefault: { useMutation },
      },
    },
  };
});

const data = {
  config: "[Interface]\n",
  deployedConfig: "[Interface]\n",
  peers: [
    {
      address: "172.16.1.2",
      deployed: true,
      enabled: true,
      id: 7,
      kind: "client",
      name: "Laptop",
      publicKey: "LaptopPubKeyAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
    },
  ],
  presharedKeys: [] as RouterOutputs["site"]["get"]["presharedKeys"],
  site: {
    assignedNetwork: "172.16.1.0/24",
    configChanged: false,
    endpointAddress: "hub.example.com:51820",
    id: 1,
    interfaceName: "wg0",
    isDefault: true,
    listenPort: 51_820,
    localAddresses: "192.168.1.0/24",
    name: "Hub",
    needsDeploy: false,
  },
} as RouterOutputs["site"]["get"];

const status: RouterOutputs["agent"]["getStatus"] = {
  appliedReleaseId: 41,
  autoUpdate: false,
  drift: false,
  enrolledAt: new Date("2026-12-01T00:00:00Z"),
  lastApply: { at: new Date("2026-12-11T11:00:00Z"), error: null, status: "applied" },
  lastSeenAt: new Date("2026-12-11T11:59:00Z"),
  online: true,
  peers: [
    {
      active: false,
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

const INSTALL_COMMAND =
  "curl -fsSL https://github.com/lukasz-karolewski/wireguard-manager/releases/latest/download/install.sh | sudo bash -s -- --adopt";

type Enrollment = RouterOutputs["agent"]["getEnrollment"];
const activeEnrollment: Enrollment = { enrolledAt: new Date("2026-12-01T00:00:00Z"), revokedAt: null };
const notReported: RouterOutputs["agent"]["getStatus"] = {
  ...status!,
  lastApply: null,
  lastSeenAt: null,
  online: false,
  peers: [],
  version: null,
};

interface Overrides {
  configChanged?: boolean;
  interfaceName?: string;
  needsDeploy?: boolean;
}

interface Agent {
  agentEndpointSet?: boolean;
  agentStatus?: RouterOutputs["agent"]["getStatus"];
  enrollment?: Enrollment;
  releases?: RouterOutputs["agent"]["getReleases"];
}

function detail(overrides: Overrides = {}, agent: Agent = {}) {
  return (
    <NiceModal.Provider>
      <SiteDetail
        agentEndpointSet={agent.agentEndpointSet ?? true}
        agentStatus={agent.agentStatus === undefined ? status : agent.agentStatus}
        data={{ ...data, site: { ...data.site, ...overrides } } as RouterOutputs["site"]["get"]}
        enrollment={agent.enrollment === undefined ? activeEnrollment : agent.enrollment}
        releases={agent.releases ?? releases}
      />
    </NiceModal.Provider>
  );
}

function renderDetail(overrides: Overrides = {}, agent: Agent = {}) {
  return render(detail(overrides, agent));
}

function setupSteps() {
  const card = screen.getByRole("region", { name: /set up the agent/i });
  return within(card).getAllByRole("listitem");
}

describe("SiteDetail", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("offers no Deploy button when there is nothing to deploy", () => {
    renderDetail();

    expect(screen.queryByRole("button", { name: /deploy/i })).not.toBeInTheDocument();
  });

  test("deploys pending config changes straight away", async () => {
    const user = userEvent.setup();
    renderDetail({ configChanged: true, needsDeploy: true });

    await user.click(screen.getByRole("button", { name: "Deploy" }));

    expect(deploy).toHaveBeenCalledWith({ id: 1 });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  test("asks before overwriting edits made on the site, then deploys", async () => {
    const user = userEvent.setup();
    renderDetail({ configChanged: true, needsDeploy: true }, { agentStatus: { ...status!, drift: true } });

    await user.click(screen.getByRole("button", { name: "Deploy" }));
    const dialog = await screen.findByRole("dialog", { name: /overwrite edits/i });
    expect(deploy).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Overwrite and deploy" }));

    expect(deploy).toHaveBeenCalledWith({ id: 1 });
  });

  test("does not deploy when overwriting the site's edits is cancelled", async () => {
    const user = userEvent.setup();
    renderDetail({}, { agentStatus: { ...status!, drift: true } });

    await user.click(screen.getByRole("button", { name: "Overwrite" }));
    await user.click(await screen.findByRole("button", { name: "Cancel" }));

    expect(deploy).not.toHaveBeenCalled();
  });

  test("shows the agent's status, its peers and the site's releases", () => {
    renderDetail();

    expect(screen.getByText("Online")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Laptop" })).toHaveAttribute("href", "/clients/7");
    expect(screen.getByText("#41")).toBeInTheDocument();
  });

  test("lists only the three most recent releases, with a link to the rest", () => {
    renderDetail({}, { releases: [44, 43, 42, 41].map((id) => ({ ...releases[0]!, id })) });

    const section = screen.getByRole("heading", { name: "Recent releases" }).closest("section")!;
    expect(within(section).getAllByRole("listitem")).toHaveLength(3);
    expect(within(section).queryByText("#41")).not.toBeInTheDocument();
    expect(within(section).getByRole("link", { name: "Release history" })).toHaveAttribute("href", "/sites/1/versions");
  });

  test("keeps agent settings and the generated config closed until asked for", async () => {
    const user = userEvent.setup();
    renderDetail();

    expect(screen.getByRole("button", { name: "Revoke" })).not.toBeVisible();
    expect(screen.getByRole("button", { name: "Copy config" })).not.toBeVisible();
    await user.click(screen.getByText("Agent settings"));

    expect(screen.getByRole("button", { name: "Revoke" })).toBeVisible();
  });

  test("copies the generated config", async () => {
    const user = userEvent.setup();
    renderDetail();

    await user.click(screen.getByText("Generated config"));
    await user.click(screen.getByRole("button", { name: "Copy config" }));

    await expect(navigator.clipboard.readText()).resolves.toBe(data.config);
  });

  test("re-reads the page when the polled apply outcome changes", () => {
    const { rerender } = renderDetail();

    rerender(detail({}, { agentStatus: { ...status!, appliedReleaseId: 42 } }));

    expect(refresh).toHaveBeenCalledOnce();
  });

  test("does not re-read the page while the apply outcome stays the same", () => {
    const { rerender } = renderDetail();

    rerender(detail({}, { agentStatus: { ...status!, lastSeenAt: new Date("2026-12-11T12:00:00Z") } }));

    expect(refresh).not.toHaveBeenCalled();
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

  describe("agent setup", () => {
    test("walks an un-enrolled site through installing, enrolling and running the bundle in one card", () => {
      renderDetail({}, { agentStatus: null, enrollment: null });

      const steps = setupSteps();
      expect(steps).toHaveLength(3);
      expect(within(steps[0]!).getByText(INSTALL_COMMAND)).toBeInTheDocument();
      expect(within(steps[0]!).getByText(/keeps the site.s existing WireGuard key/)).toBeInTheDocument();
      expect(within(steps[1]!).getByRole("button", { name: "Enroll agent" })).toBeEnabled();
      expect(within(steps[2]!).getByText(/sudo wg-agent enroll <bundle>/)).toBeInTheDocument();
      expect(steps[0]).toHaveAttribute("aria-current", "step");

      expect(screen.queryByText("Not enrolled")).not.toBeInTheDocument();
      expect(screen.queryByText(/no agent has reported/i)).not.toBeInTheDocument();
      expect(screen.queryByText("Agent settings")).not.toBeInTheDocument();
    });

    test("copies the install command", async () => {
      const user = userEvent.setup();
      renderDetail({}, { agentStatus: null, enrollment: null });

      await user.click(screen.getByRole("button", { name: /copy install command/i }));

      await expect(navigator.clipboard.readText()).resolves.toBe(INSTALL_COMMAND);
    });

    test("passes the site's interface to the installer when it isn't wg0", () => {
      renderDetail({ interfaceName: "wg1" }, { agentStatus: null, enrollment: null });

      expect(within(setupSteps()[0]!).getByText(`${INSTALL_COMMAND} --interface wg1`)).toBeInTheDocument();
    });

    test("blocks enrolling until the Agent endpoint is set", () => {
      renderDetail({}, { agentEndpointSet: false, agentStatus: null, enrollment: null });

      expect(screen.getByRole("link", { name: /agent endpoint/i })).toHaveAttribute("href", "/global-settings");
      expect(within(setupSteps()[1]!).getByRole("button", { name: "Enroll agent" })).toBeDisabled();
    });

    test("treats a revoked agent as not enrolled", () => {
      renderDetail(
        {},
        { agentStatus: { ...status!, online: false }, enrollment: { ...activeEnrollment!, revokedAt: new Date() } },
      );

      expect(within(setupSteps()[1]!).getByRole("button", { name: "Enroll agent" })).toBeEnabled();
      expect(screen.queryByText("Revoked")).not.toBeInTheDocument();
      expect(screen.queryByText("Agent settings")).not.toBeInTheDocument();
    });

    test("waits for an enrolled agent that hasn't reported yet, keeping rotate and revoke reachable", () => {
      renderDetail({}, { agentStatus: notReported });

      const steps = setupSteps();
      expect(within(steps[0]!).getByText(/done/i)).toBeInTheDocument();
      expect(within(steps[1]!).getByText(/done/i)).toBeInTheDocument();
      expect(steps[2]).toHaveAttribute("aria-current", "step");
      expect(within(steps[2]!).getByText(/waiting for the agent to connect/i)).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /rotate credential/i })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Revoke" })).toBeInTheDocument();
      expect(screen.queryByText("Agent settings")).not.toBeInTheDocument();
    });

    test("shows a reported agent's settings with its enrollment actions and no duplicate badges", () => {
      renderDetail();

      const card = screen.getByText("Agent settings").closest("details")!;
      expect(within(card).getByRole("button", { name: "Re-enroll" })).toBeInTheDocument();
      expect(within(card).getByRole("button", { name: /rotate credential/i })).toBeInTheDocument();
      expect(within(card).getByRole("button", { name: "Revoke" })).toBeInTheDocument();
      expect(screen.queryByRole("region", { name: /set up the agent/i })).not.toBeInTheDocument();
      expect(screen.queryByText("Enrolled")).not.toBeInTheDocument();
      expect(screen.queryByText("Not enrolled")).not.toBeInTheDocument();
    });
  });
});
