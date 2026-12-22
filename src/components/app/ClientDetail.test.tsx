import NiceModal from "@ebay/nice-modal-react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, test, vi } from "vitest";

import type { RouterOutputs } from "~/trpc/shared";
import { ClientDetail } from "./ClientDetail";

const mutations = vi.hoisted(() => ({ addToSite: vi.fn(), removeFromSite: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/clients/4", useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("~/trpc/react", () => {
  const useMutation = () => ({ isPending: false, mutate: vi.fn() });
  return {
    api: {
      client: {
        addToSite: { useMutation: () => ({ isPending: false, mutate: mutations.addToSite }) },
        disable: { useMutation },
        enable: { useMutation },
        getConnections: {
          useQuery: (_input: unknown, options: { initialData: unknown }) => ({
            data: options.initialData,
            refetch: vi.fn(),
          }),
        },
        removeFromSite: { useMutation: () => ({ isPending: false, mutate: mutations.removeFromSite }) },
      },
    },
  };
});

type Connection = RouterOutputs["client"]["getConnections"][number];

const home = { id: 1, isDefault: true, name: "Home", publicKey: "home-key" };
const cabin = { id: 2, isDefault: false, name: "Cabin", publicKey: "cabin-key" };
const sites = [home, cabin] as RouterOutputs["site"]["getAll"];

function connection(state: Connection["state"], siteId = 1, latestHandshake: Date | null = null): Connection {
  return { address: null, endpoint: null, latestHandshake, rxBytes: 0, siteId, state, txBytes: 0 };
}

function renderDetail({ connections = [connection("never")], enabled = true } = {}) {
  const clientData = {
    client: {
      createdAt: new Date("2026-12-01T00:00:00Z"),
      createdBy: { email: "alice@example.com", name: "Alice" },
      enabled,
      id: 4,
      name: "Laptop",
      owner: { email: "alice@example.com", name: "Alice" },
      sites: [home],
    },
    configs: enabled ? [{ configs: [{ type: "localOnly", value: "[Interface]" }], site: home }] : [],
  } as unknown as RouterOutputs["client"]["get"];

  return render(
    <NiceModal.Provider>
      <ClientDetail clientData={clientData} connections={connections} sites={sites} />
    </NiceModal.Provider>,
  );
}

const notice = (name: RegExp) => screen.queryByRole("region", { name });

describe("ClientDetail", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("opens device setup for a client that never connected", () => {
    renderDetail();

    expect(screen.getByRole("button", { name: "Copy config" })).toBeVisible();
  });

  test("keeps device setup closed once the client has connected", () => {
    renderDetail({ connections: [connection("idle", 1, new Date("2026-12-10T00:00:00Z"))] });

    expect(screen.getByRole("button", { name: "Copy config" })).not.toBeVisible();
  });

  test.each([
    ["not_deployed", 1, "Home", /can't connect until you deploy/i],
    ["removed", 2, "Cabin", /can still connect until you deploy/i],
  ] as const)("waits for a deploy of a %s site", (state, siteId, siteName, message) => {
    renderDetail({ connections: [connection(state, siteId)] });

    const waiting = notice(/waiting for a deploy/i)!;
    expect(within(waiting).getByText(message)).toBeInTheDocument();
    expect(within(waiting).getByRole("link", { name: siteName })).toHaveAttribute("href", `/sites/${siteId}`);
  });

  test("shows no deploy notice when every site is up to date", () => {
    renderDetail();

    expect(notice(/waiting for a deploy/i)).not.toBeInTheDocument();
  });

  test("warns that sites still accept a disabled client", () => {
    renderDetail({ enabled: false });

    const warning = notice(/sites still accept it/i)!;
    expect(within(warning).getByRole("link", { name: "Home" })).toBeInTheDocument();
  });

  test("offers no device setup for a disabled client", () => {
    renderDetail({ enabled: false });

    expect(screen.queryByText("Set up a device")).not.toBeInTheDocument();
  });

  test("does not wait for a deploy to give a disabled client access", () => {
    renderDetail({ connections: [connection("not_deployed")], enabled: false });

    expect(notice(/waiting for a deploy/i)).not.toBeInTheDocument();
  });

  test("adds the client to a site", async () => {
    const user = userEvent.setup();
    renderDetail();

    await user.click(screen.getByRole("button", { name: "Add to Cabin" }));

    expect(mutations.addToSite).toHaveBeenCalledWith({ clientId: 4, siteId: 2 });
  });

  test("removes the client from a site", async () => {
    const user = userEvent.setup();
    renderDetail();

    await user.click(screen.getByRole("button", { name: "Remove from Home" }));

    expect(mutations.removeFromSite).toHaveBeenCalledWith({ clientId: 4, siteId: 1 });
  });
});
