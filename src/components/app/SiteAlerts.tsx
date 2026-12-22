import type { FC, ReactNode } from "react";

import { describeConfigChanges } from "~/lib/config-changes";
import type { RouterOutputs } from "~/trpc/shared";
import { Button } from "../ui/button";
import { Notice } from "../ui/notice";
import { ConfigDiff } from "./ConfigDiff";

interface Props {
  config: string;
  configChanged: boolean;
  deployedConfig: string;
  deploying: boolean;
  /** The config on the site was edited by hand, so a deploy overwrites those edits. */
  drift: boolean;
  /** The site's newest release, whether or not it has been applied. */
  latestRelease: RouterOutputs["agent"]["getReleases"][number] | undefined;
  needsDeploy: boolean;
  onDeploy: () => void;
}

/** What needs a decision on this site, each with the deploy that resolves it. Renders nothing when all is well. */
export const SiteAlerts: FC<Props> = ({
  config,
  configChanged,
  deployedConfig,
  deploying,
  drift,
  latestRelease,
  needsDeploy,
  onDeploy,
}) => {
  const failed = latestRelease?.status === "failed" || latestRelease?.status === "rolled_back";
  // A release on its way to the site already replaces the edited file.
  const overwriting = latestRelease?.status === "pending" && !needsDeploy;
  const deployButton = (label: string) => (
    <Button disabled={deploying} onClick={onDeploy}>
      {label}
    </Button>
  );

  return (
    <>
      {failed ? (
        <Notice
          action={configChanged ? null : deployButton("Deploy again")}
          title={`Release #${latestRelease.id} ${latestRelease.status === "failed" ? "failed to apply" : "was rolled back"}`}
          tone="danger"
        >
          {latestRelease.error ? (
            <pre className="whitespace-pre-wrap font-mono text-caption text-danger">{latestRelease.error}</pre>
          ) : null}
        </Notice>
      ) : null}
      {drift && !overwriting ? (
        <Notice
          action={needsDeploy ? null : deployButton("Overwrite")}
          title="The config was edited on the site"
          tone="warning"
        >
          <p>
            The config file on the site no longer matches the release it runs. Copy anything worth keeping into this
            site&apos;s settings; the next deploy replaces the file.
          </p>
        </Notice>
      ) : null}
      {configChanged || (needsDeploy && !failed) ? (
        <Notice
          action={deployButton("Deploy")}
          title={deployedConfig ? "Changes to deploy" : "Not deployed yet"}
          tone="warning"
        >
          <ChangeSummary config={config} configChanged={configChanged} deployedConfig={deployedConfig} />
          {configChanged ? (
            <details>
              <summary className="cursor-pointer font-medium text-ink-muted hover:text-ink">
                Review config changes
              </summary>
              <div className="mt-3">
                <ConfigDiff leftLabel="Deployed" newValue={config} oldValue={deployedConfig} rightLabel="New" />
              </div>
            </details>
          ) : null}
        </Notice>
      ) : null}
    </>
  );
};

const MAX_NAMES = 4;

/** "Cabin, Laptop and 3 more" */
function listNames(names: string[]): string {
  const hidden = names.length - MAX_NAMES;
  if (hidden > 0) return `${names.slice(0, MAX_NAMES).join(", ")} and ${hidden} more`;
  return names.join(", ");
}

const ChangeSummary: FC<Pick<Props, "config" | "configChanged" | "deployedConfig">> = ({
  config,
  configChanged,
  deployedConfig,
}) => {
  if (!configChanged) return <p>The latest release was never applied on the site. Deploy it again.</p>;

  if (config === deployedConfig) {
    return <p>The site already runs this config. Deploying it again replaces the release that didn&apos;t apply.</p>;
  }

  const { added, interfaceChanged, removed, updated } = describeConfigChanges(deployedConfig, config);
  const lines: { key: string; text: ReactNode }[] = [];
  if (added.length > 0) lines.push({ key: "added", text: `Adds ${listNames(added)}` });
  if (removed.length > 0) lines.push({ key: "removed", text: `Removes ${listNames(removed)}` });
  if (updated.length > 0) lines.push({ key: "updated", text: `Updates ${listNames(updated)}` });
  if (interfaceChanged && deployedConfig) {
    lines.push({ key: "interface", text: "Changes this site's interface settings" });
  }
  if (lines.length === 0) return <p>Only comments or formatting differ.</p>;

  return (
    <ul className="list-disc pl-5">
      {lines.map(({ key, text }) => (
        <li key={key}>{text}</li>
      ))}
    </ul>
  );
};
