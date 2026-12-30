import NiceModal from "@ebay/nice-modal-react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { SitePresharedKeys } from "./SitePresharedKeys";

const mutate = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("~/trpc/react", () => ({
  api: { site: { setPresharedKey: { useMutation: () => ({ isPending: false, mutate }) } } },
}));

async function renderOpen() {
  const user = userEvent.setup();
  render(
    <NiceModal.Provider>
      <SitePresharedKeys
        links={[
          { blocked: false, hasKey: false, id: 2, name: "Cabin", state: "off", waitingFor: [] },
          { blocked: false, hasKey: true, id: 3, name: "Beach", state: "rolling_out", waitingFor: ["Beach", "Hub"] },
          { blocked: false, hasKey: true, id: 4, name: "Office", state: "on", waitingFor: [] },
        ]}
        site={{ id: 1, name: "Hub" }}
      />
    </NiceModal.Provider>,
  );
  await user.click(screen.getByText("Preshared keys"));
  return user;
}

const row = (name: string) => within(screen.getByText(name, { selector: "li span" }).closest("li")!);

describe("SitePresharedKeys", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("shows each link's state, what is left to deploy and the actions that apply", async () => {
    await renderOpen();

    expect(screen.getByText(/On for 1 of 3/)).toBeInTheDocument();
    expect(row("Cabin").getByText("Off")).toBeInTheDocument();
    expect(row("Cabin").getByRole("button", { name: "Add key for Cabin" })).toBeInTheDocument();
    expect(row("Cabin").queryByRole("button", { name: /remove/i })).not.toBeInTheDocument();
    expect(row("Beach").getByText("Not deployed yet")).toBeInTheDocument();
    expect(row("Beach").getByText("Deploy Beach, then Hub.")).toBeInTheDocument();
    expect(row("Office").getByText("On")).toBeInTheDocument();
    expect(row("Office").getByRole("button", { name: "Replace key for Office" })).toBeInTheDocument();
    expect(row("Office").getByRole("button", { name: "Remove key for Office" })).toBeInTheDocument();
    expect(row("Office").queryByText(/^Deploy /)).not.toBeInTheDocument();
  });

  test.each([
    ["Add key for Cabin", "Add key", "generate", 2],
    ["Remove key for Office", "Remove key", "remove", 4],
  ])("'%s' changes the key only after confirming", async (trigger, confirm, action, peerId) => {
    const user = await renderOpen();

    await user.click(screen.getByRole("button", { name: trigger }));
    const dialog = await screen.findByRole("dialog");
    expect(mutate).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: confirm }));

    expect(mutate).toHaveBeenCalledExactlyOnceWith({ action, id: 1, peerId });
  });
});
