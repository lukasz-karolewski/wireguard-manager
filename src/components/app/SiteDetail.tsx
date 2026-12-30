"use client";

import NiceModal from "@ebay/nice-modal-react";
import NextLink from "next/link";
import { useRouter } from "next/navigation";
import { type FC, useEffect, useRef } from "react";
import { toast } from "react-hot-toast";

import { mergePeers } from "~/lib/site-peers";
import { api } from "~/trpc/react";
import type { RouterOutputs } from "~/trpc/shared";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Disclosure } from "../ui/disclosure";
import PageHeader from "../ui/page-header";
import { AddEditSiteModal, mapSiteForEdit } from "./AddEditSiteModal";
import { AgentCredentialActions } from "./AgentEnrollmentControls";
import { AgentSettings } from "./AgentSettings";
import { AgentSetupCard } from "./AgentSetupCard";
import ConfirmModal from "./ConfirmModal";
import { ReleaseList } from "./ReleaseList";
import { SiteAlerts } from "./SiteAlerts";
import { SiteNetworkCard } from "./SiteNetworkCard";
import { SiteOverview } from "./SiteOverview";
import { SitePeerTable } from "./SitePeerTable";
import { SitePresharedKeys } from "./SitePresharedKeys";

interface SiteDetailProps {
  agentEndpointSet: boolean;
  agentStatus: RouterOutputs["agent"]["getStatus"];
  data: RouterOutputs["site"]["get"];
  enrollment: RouterOutputs["agent"]["getEnrollment"];
  releases: RouterOutputs["agent"]["getReleases"];
}

/** How often the agent's status is re-read, so it shows online/offline promptly. */
const AGENT_STATUS_POLL_MS = 5000;

/** Releases listed on the page itself; the rest are in the release history. */
const RECENT_RELEASES = 3;

export const SiteDetail: FC<SiteDetailProps> = ({ agentEndpointSet, agentStatus, data, enrollment, releases }) => {
  const router = useRouter();
  const { data: liveAgentStatus, refetch: refetchAgentStatus } = api.agent.getStatus.useQuery(
    { siteId: data.site.id },
    { initialData: agentStatus, refetchInterval: AGENT_STATUS_POLL_MS },
  );
  const { mutate: setRollbackTimeout } = api.agent.setRollbackTimeout.useMutation({
    onError: (err) => {
      toast.error(err.message);
    },
    onSuccess: () => {
      toast.success("Rollback timeout saved. Rotate the credential or re-enroll to deliver it to the agent.");
      router.refresh();
    },
  });
  const { isPending: isSavingAutoUpdate, mutate: setAutoUpdate } = api.agent.setAutoUpdate.useMutation({
    onError: (err) => {
      toast.error(err.message);
    },
    // Awaited, so the checkbox stays disabled until it shows the saved value.
    onSuccess: async ({ autoUpdate }) => {
      await refetchAgentStatus();
      toast.success(`Automatic agent updates turned ${autoUpdate ? "on" : "off"}`);
    },
  });
  const { isPending: isRequestingUpdate, mutate: requestUpdate } = api.agent.requestUpdate.useMutation({
    onError: (err) => {
      toast.error(err.message);
    },
    onSuccess: () => {
      toast.success("Update requested. If there is a newer version, it shows here within a few minutes.");
    },
  });
  const enrolled = enrollment !== null && enrollment.revokedAt === null;
  // Until an enrolled agent has reported once, the page shows setup steps instead of its status.
  const reportedStatus = enrolled && liveAgentStatus?.lastSeenAt ? liveAgentStatus : null;

  const latestRelease = releases[0];
  const drift = reportedStatus?.drift ?? false;
  const peers = mergePeers(data.peers, reportedStatus?.peers ?? []);

  // The polled status is the first to know that the agent applied (or failed) a release; the releases and the
  // config state are rendered on the server, so re-read them when that happens.
  const applyOutcome = `${liveAgentStatus?.appliedReleaseId}/${liveAgentStatus?.lastApply?.at?.getTime()}`;
  const shownApplyOutcome = useRef(applyOutcome);
  useEffect(() => {
    if (shownApplyOutcome.current === applyOutcome) return;
    shownApplyOutcome.current = applyOutcome;
    router.refresh();
  }, [applyOutcome, router]);

  const { isPending: isDeploying, mutate: deploy } = api.site.deploy.useMutation({
    onError: (err) => {
      toast.error(err.message);
    },
    onSuccess: () => {
      toast.success("Release created");
      router.refresh();
    },
  });

  const { mutate: setAsDefault } = api.site.setAsDefault.useMutation({
    onSuccess: () => {
      toast.success(`${data.site.name} is now the default site`);
      router.refresh();
    },
  });

  const onDeploy = async () => {
    if (drift) {
      await NiceModal.show(ConfirmModal, {
        actionName: "Overwrite and deploy",
        message: (
          <p>
            The config on <strong>{data.site.name}</strong> was edited by hand. Deploying replaces those edits.
          </p>
        ),
        title: "Overwrite edits on the site?",
      });
    }
    deploy({ id: data.site.id });
  };

  return (
    <>
      <PageHeader
        badge={data.site.isDefault ? <Badge variant="accent">Default</Badge> : null}
        parents={[{ href: "/sites", label: "Sites" }]}
        title={data.site.name}
      >
        {!data.site.isDefault && (
          <Button
            onClick={() => {
              setAsDefault({ id: data.site.id });
            }}
            variant="ghost"
          >
            Mark as default
          </Button>
        )}
        <Button
          onClick={async () => {
            await NiceModal.show(AddEditSiteModal, {
              keyManagedByAgent: Boolean(enrollment),
              site: mapSiteForEdit(data.site),
            });
            router.refresh();
          }}
          variant="secondary"
        >
          Edit site
        </Button>
      </PageHeader>

      <div className="flex flex-col gap-8">
        <div className="flex flex-col gap-4">
          {reportedStatus ? (
            <SiteOverview
              latestRelease={latestRelease}
              needsDeploy={data.site.needsDeploy}
              peers={peers}
              status={reportedStatus}
            />
          ) : (
            <AgentSetupCard
              agentEndpointSet={agentEndpointSet}
              enrolled={enrolled}
              interfaceName={data.site.interfaceName}
              siteId={data.site.id}
              siteName={data.site.name}
            />
          )}
          <SiteAlerts
            config={data.config}
            configChanged={data.site.configChanged}
            deployedConfig={data.deployedConfig}
            deploying={isDeploying}
            drift={drift}
            latestRelease={latestRelease}
            needsDeploy={data.site.needsDeploy}
            onDeploy={() => {
              void onDeploy();
            }}
          />
        </div>

        <section>
          <h2 className="mb-3">Peers</h2>
          <SitePeerTable monitored={reportedStatus !== null} peers={peers} />
        </section>

        <div className="grid gap-8 lg:grid-cols-2">
          <section className="min-w-0">
            <h2 className="mb-3">Network</h2>
            <SiteNetworkCard site={data.site} />
          </section>
          <section className="min-w-0">
            <div className="mb-3 flex items-baseline justify-between gap-4">
              <h2>Recent releases</h2>
              {releases.length > 0 ? (
                <NextLink
                  className="text-accent text-label underline-offset-4 hover:underline"
                  href={`/sites/${data.site.id}/versions`}
                >
                  Release history
                </NextLink>
              ) : null}
            </div>
            <ReleaseList
              currentId={liveAgentStatus?.appliedReleaseId ?? null}
              releases={releases.slice(0, RECENT_RELEASES)}
            />
          </section>
        </div>

        <div className="flex flex-col gap-3">
          {reportedStatus ? (
            <Disclosure description="Updates, rollback timeout and credential" title="Agent settings">
              <AgentSettings
                actions={
                  <AgentCredentialActions
                    agentEndpointSet={agentEndpointSet}
                    showReEnroll={true}
                    siteId={data.site.id}
                    siteName={data.site.name}
                  />
                }
                onAutoUpdateChange={(autoUpdate) => {
                  setAutoUpdate({ autoUpdate, siteId: data.site.id });
                }}
                onRollbackTimeoutChange={(rollbackTimeoutSeconds) => {
                  setRollbackTimeout({ rollbackTimeoutSeconds, siteId: data.site.id });
                }}
                onUpdate={() => {
                  requestUpdate({ siteId: data.site.id });
                }}
                savingAutoUpdate={isSavingAutoUpdate}
                status={reportedStatus}
                updating={isRequestingUpdate}
              />
            </Disclosure>
          ) : null}
          {data.presharedKeys.length > 0 ? <SitePresharedKeys links={data.presharedKeys} site={data.site} /> : null}
          <Disclosure
            description={`The full ${data.site.interfaceName}.conf, without the site's private key`}
            title="Generated config"
          >
            <div className="flex flex-col items-start gap-3">
              <Button
                onClick={() => {
                  void navigator.clipboard.writeText(data.config);
                  toast.success("Copied to clipboard");
                }}
                size="sm"
                variant="secondary"
              >
                Copy config
              </Button>
              <pre className="w-full overflow-x-auto rounded-md bg-surface-2 p-3 font-mono text-caption leading-5">
                {data.config}
              </pre>
            </div>
          </Disclosure>
        </div>
      </div>
    </>
  );
};
