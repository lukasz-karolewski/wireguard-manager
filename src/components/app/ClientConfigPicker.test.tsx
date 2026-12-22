import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";

import type { RouterOutputs } from "~/trpc/shared";
import { downloadConfigBundle } from "~/utils";
import { ClientConfigPicker } from "./ClientConfigPicker";

vi.mock("~/utils", () => ({ downloadConfigBundle: vi.fn() }));

type Configs = RouterOutputs["client"]["get"]["configs"];

const BASIC = ["localOnly", "allTraffic"];
const WITH_DNS = [...BASIC, "localOnlyDNS", "allTrafficDNS"];
const WITH_ALL = [...WITH_DNS, "localOnlyPiholeDNS", "allTrafficPiholeDNS"];

function entry(id: number, name: string, types: string[], isDefault = false) {
  return {
    configs: types.map((type) => ({ type, value: `config ${id} ${type}` })),
    site: { id, isDefault, name },
  } as Configs[number];
}

const configs = [entry(1, "Cabin", BASIC), entry(2, "Home", WITH_ALL, true)];

const select = (label: RegExp) => screen.getByLabelText(label, { selector: "select" });
const dnsChoices = () =>
  within(select(/^DNS/))
    .getAllByRole("option")
    .map((option) => option.textContent);

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ClientConfigPicker", () => {
  test("starts on the default site with local-only traffic and the device's DNS", () => {
    render(<ClientConfigPicker clientId={7} configs={configs} />);

    expect(select(/connect through/i)).toHaveValue("2");
    expect(select(/send through/i)).toHaveValue("local");
    expect(select(/^DNS/)).toHaveValue("device");
    expect(screen.getByText("config 2 localOnly")).toBeInTheDocument();
  });

  test.each([
    [/connect through/i, "1", "config 1 localOnly"],
    [/send through/i, "all", "config 2 allTraffic"],
    [/^DNS/, "pihole", "config 2 localOnlyPiholeDNS"],
  ])("changing %s to %s changes the config text", async (name, value, expected) => {
    const user = userEvent.setup();
    render(<ClientConfigPicker clientId={7} configs={configs} />);

    await user.selectOptions(select(name), value);

    expect(screen.getByText(expected)).toBeInTheDocument();
  });

  test("offers only the DNS choices that have a config", () => {
    render(<ClientConfigPicker clientId={7} configs={[entry(1, "Cabin", WITH_DNS)]} />);

    expect(dnsChoices()).toEqual(["Keep the device's own", "The site's DNS server"]);
  });

  test("hides the DNS choice when the site has no DNS configs", () => {
    render(<ClientConfigPicker clientId={7} configs={[entry(1, "Cabin", BASIC)]} />);

    expect(screen.queryByLabelText(/^DNS/)).not.toBeInTheDocument();
  });

  test("falls back to the device's DNS on a site lacking the chosen one", async () => {
    const user = userEvent.setup();
    render(<ClientConfigPicker clientId={7} configs={[entry(1, "Cabin", WITH_DNS), configs[1]!]} />);

    await user.selectOptions(select(/^DNS/), "pihole");
    await user.selectOptions(select(/connect through/i), "1");

    expect(select(/^DNS/)).toHaveValue("device");
    expect(screen.getByText("config 1 localOnly")).toBeInTheDocument();
  });

  test.each(["Home", "Grandma's house in the mountains", "Łódź / Büro #2", "abcdefghijklmn opq", "***"])(
    "downloads %j under a valid WireGuard tunnel name",
    async (siteName) => {
      const user = userEvent.setup();
      vi.stubGlobal(
        "URL",
        Object.assign(class extends URL {}, { createObjectURL: () => "blob:config", revokeObjectURL: vi.fn() }),
      );
      let filename = "";
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
        filename = this.download;
      });
      render(<ClientConfigPicker clientId={7} configs={[entry(1, siteName, BASIC)]} />);

      await user.click(screen.getByRole("button", { name: /\.conf$/ }));

      expect(filename).toMatch(/^[a-zA-Z0-9_=+.-]{1,15}\.conf$/);
    },
  );

  test("downloads the chosen site's bundle", async () => {
    const user = userEvent.setup();
    render(<ClientConfigPicker clientId={7} configs={configs} />);

    await user.selectOptions(select(/connect through/i), "1");
    await user.click(screen.getByRole("button", { name: "Cabin (.zip)" }));

    expect(downloadConfigBundle).toHaveBeenCalledExactlyOnceWith(7, 1);
  });

  test("downloads the bundle for all sites without a site id", async () => {
    const user = userEvent.setup();
    render(<ClientConfigPicker clientId={7} configs={configs} />);

    await user.click(screen.getByRole("button", { name: "All 2 sites (.zip)" }));

    expect(downloadConfigBundle).toHaveBeenCalledExactlyOnceWith(7);
  });

  test("offers no all-sites bundle when there is only one site", () => {
    render(<ClientConfigPicker clientId={7} configs={[entry(1, "Cabin", BASIC)]} />);

    expect(screen.getByRole("button", { name: "Cabin (.zip)" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^All .* sites/ })).not.toBeInTheDocument();
  });
});
