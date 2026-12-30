import NiceModal from "@ebay/nice-modal-react";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { ClientPresharedKey } from "./ClientPresharedKey";

const mutate = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("~/trpc/react", () => ({
  api: { client: { setPresharedKey: { useMutation: () => ({ isPending: false, mutate }) } } },
}));

async function renderOpen(presharedKey: null | string) {
  const user = userEvent.setup();
  render(
    <NiceModal.Provider>
      <ClientPresharedKey client={{ id: 7, name: "Laptop", presharedKey }} />
    </NiceModal.Provider>,
  );
  await user.click(screen.getByText("Preshared key"));
  return user;
}

describe("ClientPresharedKey", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("offers only adding a key to a client without one", async () => {
    await renderOpen(null);

    expect(screen.getByText("Off")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add key" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Remove" })).not.toBeInTheDocument();
  });

  test("offers replacing and removing a client's key, without showing it", async () => {
    await renderOpen("secret-preshared-key");

    expect(screen.getByText(/^On\./)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Replace key" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove" })).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent("secret-preshared-key");
  });

  test.each([
    [null, "Add key", "Add key", "generate"],
    ["key", "Remove", "Remove key", "remove"],
  ])("with key %s, '%s' changes it only after confirming", async (presharedKey, trigger, confirm, action) => {
    const user = await renderOpen(presharedKey);

    await user.click(screen.getByRole("button", { name: trigger }));
    const dialog = await screen.findByRole("dialog");
    expect(mutate).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: confirm }));

    expect(mutate).toHaveBeenCalledExactlyOnceWith({ action, id: 7 });
  });
});
