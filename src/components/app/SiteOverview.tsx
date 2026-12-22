import type { FC, ReactNode } from "react";

import type { SitePeer } from "~/lib/site-peers";
import type { RouterOutputs } from "~/trpc/shared";
import { plural } from "~/utils";
import { cardClassName } from "../ui/card";
import { StatusDot } from "../ui/status-dot";
import { RelativeTime } from "../ui/timestamp";

type AgentStatus = NonNullable<RouterOutputs["agent"]["getStatus"]>;
type Release = RouterOutputs["agent"]["getReleases"][number];

interface Props {
  /** The site's newest release, whether or not it has been applied. */
  latestRelease: Release | undefined;
  needsDeploy: boolean;
  peers: SitePeer[];
  status: AgentStatus;
}

/** The three things to know about a site at a glance: is it up, does it run the right config, who is connected. */
export const SiteOverview: FC<Props> = ({ latestRelease, needsDeploy, peers, status }) => {
  const config = configState({ latestRelease, needsDeploy, status });
  const active = peers.filter((peer) => peer.state === "active");
  const activeSites = active.filter((peer) => peer.kind === "site").length;
  const activeClients = active.filter((peer) => peer.kind === "client").length;
  const configured = peers.filter((peer) => peer.kind !== "other").length;

  return (
    <dl
      className={`${cardClassName} grid divide-y divide-border sm:grid-cols-3 sm:divide-x sm:divide-y-0`}
      data-testid="site-overview"
    >
      <Fact
        detail={
          <>
            {status.online ? null : (
              <>
                Last seen <RelativeTime value={status.lastSeenAt} />,{" "}
              </>
            )}
            {status.version ?? "version unknown"}
          </>
        }
        label="Agent"
        tone={status.online ? "success" : "danger"}
        value={status.online ? "Online" : "Offline"}
      />
      <Fact
        detail={
          status.appliedReleaseId === null ? (
            "No release applied yet"
          ) : (
            <>
              Running release #{status.appliedReleaseId}
              {status.lastApply?.status === "applied" && status.lastApply.at ? (
                <>
                  , applied <RelativeTime value={status.lastApply.at} />
                </>
              ) : null}
            </>
          )
        }
        label="Config"
        tone={config.tone}
        value={config.label}
      />
      <Fact
        detail={
          status.online
            ? `${activeSites} ${plural(activeSites, "site")}, ${activeClients} ${plural(activeClients, "client")}`
            : "Unknown while the agent is offline"
        }
        label="Active peers"
        value={status.online ? `${activeSites + activeClients} of ${configured}` : "—"}
      />
    </dl>
  );
};

type Tone = "danger" | "neutral" | "success" | "warning";

function configState({ latestRelease, needsDeploy, status }: Omit<Props, "peers">): { label: string; tone: Tone } {
  if (latestRelease?.status === "failed") return { label: "Last deploy failed", tone: "danger" };
  if (latestRelease?.status === "rolled_back") return { label: "Last deploy rolled back", tone: "danger" };
  if (needsDeploy) return { label: "Changes to deploy", tone: "warning" };
  if (latestRelease?.status === "pending") {
    return { label: status.online ? "Applying…" : "Waiting for the agent", tone: "neutral" };
  }
  if (status.drift) return { label: "Edited on the site", tone: "warning" };
  return { label: "Up to date", tone: "success" };
}

const Fact: FC<{ detail: ReactNode; label: string; tone?: Tone; value: string }> = ({ detail, label, tone, value }) => (
  <div className="min-w-0 px-5 py-4">
    <dt className="text-caption text-ink-muted">{label}</dt>
    <dd className="mt-1">
      <span className="flex items-center gap-2 font-semibold text-ink text-subheading">
        {tone ? <StatusDot color={tone} /> : null}
        {value}
      </span>
      <span className="mt-0.5 block text-caption text-ink-muted">{detail}</span>
    </dd>
  </div>
);
