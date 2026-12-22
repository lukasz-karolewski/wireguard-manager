import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps, FC } from "react";
import { describe, expect, test, vi } from "vitest";

import type { RouterOutputs } from "~/trpc/shared";
import { SiteAlerts } from "./SiteAlerts";

type Release = RouterOutputs["agent"]["getReleases"][number];

const DEPLOYED = "[Interface]\nListenPort = 51820\n";
const peers = (...names: string[]) => names.map((name) => `[Peer]\n# ${name}\nPublicKey = ${name}-key\n`).join("\n");
const failed = { error: "wg-quick: bad endpoint", id: 41, status: "failed" } as Release;

const Alerts: FC<Partial<ComponentProps<typeof SiteAlerts>>> = (props) => (
  <SiteAlerts
    config={DEPLOYED}
    configChanged={false}
    deployedConfig={DEPLOYED}
    deploying={false}
    drift={false}
    latestRelease={undefined}
    needsDeploy={false}
    onDeploy={() => {}}
    {...props}
  />
);
const changed = { config: `${DEPLOYED}\n${peers("Laptop")}`, configChanged: true, needsDeploy: true };

describe("SiteAlerts", () => {
  test("renders nothing when all is well", () => {
    const { container } = render(<Alerts />);

    expect(container).toBeEmptyDOMElement();
  });

  test("summarises pending changes and deploys them", async () => {
    const user = userEvent.setup();
    const onDeploy = vi.fn();
    render(<Alerts {...changed} onDeploy={onDeploy} />);

    expect(screen.getByRole("region", { name: "Changes to deploy" })).toBeInTheDocument();
    expect(screen.getByText("Adds Laptop")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Deploy" }));

    expect(onDeploy).toHaveBeenCalledOnce();
  });

  test("keeps the config diff closed until asked for", async () => {
    const user = userEvent.setup();
    render(<Alerts {...changed} />);

    expect(screen.getByRole("group", { name: "Lines to show" })).not.toBeVisible();
    await user.click(screen.getByText("Review config changes"));

    expect(screen.getByRole("group", { name: "Lines to show" })).toBeVisible();
  });

  test("shortens a long list of changed peers", () => {
    render(<Alerts {...changed} config={`${DEPLOYED}\n${peers("A", "B", "C", "D", "E", "F")}`} />);

    expect(screen.getByText("Adds A, B, C, D and 2 more")).toBeInTheDocument();
  });

  test("calls a site with no release not deployed yet", () => {
    render(<Alerts {...changed} deployedConfig="" />);

    expect(screen.getByRole("region", { name: "Not deployed yet" })).toBeInTheDocument();
  });

  test("offers to redeploy an unchanged release that was never applied", () => {
    render(<Alerts needsDeploy={true} />);

    expect(screen.getByText(/never applied/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Deploy" })).toBeEnabled();
    expect(screen.queryByText("Review config changes")).not.toBeInTheDocument();
  });

  test("says so when the config went back to what the site already runs", () => {
    render(<Alerts configChanged={true} latestRelease={failed} needsDeploy={true} />);

    expect(screen.getByText(/already runs this config/i)).toBeInTheDocument();
  });

  test("disables deploying while a deploy is running", () => {
    render(<Alerts {...changed} deploying={true} />);

    expect(screen.getByRole("button", { name: "Deploy" })).toBeDisabled();
  });

  test.each([
    ["failed", "Release #41 failed to apply"],
    ["rolled_back", "Release #41 was rolled back"],
  ] as const)("shows the error of a %s release and offers to deploy it again", (status, title) => {
    render(<Alerts latestRelease={{ ...failed, status }} needsDeploy={true} />);

    const notice = screen.getByRole("region", { name: title });
    expect(within(notice).getByText("wg-quick: bad endpoint")).toBeInTheDocument();
    expect(within(notice).getByRole("button", { name: "Deploy again" })).toBeInTheDocument();
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });

  test("leaves deploying to the changes notice when the config changed since a failed release", () => {
    render(<Alerts {...changed} latestRelease={failed} />);

    expect(screen.getByRole("region", { name: /failed to apply/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Deploy again" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Deploy" })).toBeInTheDocument();
  });

  test("warns about edits made on the site and offers to overwrite them", async () => {
    const user = userEvent.setup();
    const onDeploy = vi.fn();
    render(<Alerts drift={true} onDeploy={onDeploy} />);

    expect(screen.getByRole("region", { name: /edited on the site/i })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Overwrite" }));

    expect(onDeploy).toHaveBeenCalledOnce();
  });

  test("stops warning about site edits once a deploy is on its way", () => {
    const { container } = render(<Alerts drift={true} latestRelease={{ ...failed, error: null, status: "pending" }} />);

    expect(container).toBeEmptyDOMElement();
  });

  test("offers a single deploy when there are both site edits and pending changes", () => {
    render(<Alerts {...changed} drift={true} />);

    expect(screen.getByRole("region", { name: /edited on the site/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Overwrite" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Deploy" })).toBeInTheDocument();
  });
});
