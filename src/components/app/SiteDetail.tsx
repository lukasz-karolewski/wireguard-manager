"use client";

import NiceModal from "@ebay/nice-modal-react";
import NextLink from "next/link";
import { useRouter } from "next/navigation";
import type { FC } from "react";
import { toast } from "react-hot-toast";

import { api } from "~/trpc/react";
import type { RouterOutputs } from "~/trpc/shared";
import { Badge } from "../ui/badge";
import { Button, buttonVariants } from "../ui/button";
import PageHeader from "../ui/page-header";
import { AddEditSiteModal, mapSiteForEdit } from "./AddEditSiteModal";
import { AgentCredentialActions } from "./AgentEnrollmentControls";
import { AgentPeerTable } from "./AgentPeerTable";
import { AgentSetupCard } from "./AgentSetupCard";
import { AgentStatusCard } from "./AgentStatusCard";
import { ConfigDiff } from "./ConfigDiff";
import { ReleaseList } from "./ReleaseList";

interface SiteDetailProps {
  agentEndpointSet: boolean;
  agentStatus: RouterOutputs["agent"]["getStatus"];
  data: RouterOutputs["site"]["get"];
  enrollment: RouterOutputs["agent"]["getEnrollment"];
  releases: RouterOutputs["agent"]["getReleases"];
}

/** How often the agent's status is re-read, so it shows online/offline promptly. */
const AGENT_STATUS_POLL_MS = 5000;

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

  const refresh = () => {
    router.refresh();
  };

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

  return (
    <>
      <PageHeader
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            <span className="font-mono text-label">{data.site.endpointAddress}</span>
            {data.site.isDefault && <Badge variant="accent">Default</Badge>}
            {data.site.needsDeploy ? (
              <Badge variant="warning">Needs redeploy</Badge>
            ) : (
              <Badge variant="success">Up to date</Badge>
            )}
          </span>
        }
        parent="Sites"
        parentHref="/sites"
        title={data.site.name}
      >
        <Button
          onClick={() => {
            void navigator.clipboard.writeText(data.config);
            toast.success("Copied to clipboard");
          }}
          variant="ghost"
        >
          Copy to clipboard
        </Button>
        <Button
          onClick={async () => {
            await NiceModal.show(AddEditSiteModal, {
              keyManagedByAgent: Boolean(enrollment),
              site: mapSiteForEdit(data.site),
            });
            refresh();
          }}
          variant="ghost"
        >
          Edit
        </Button>
        <NextLink className={buttonVariants({ variant: "ghost" })} href={`/sites/${data.site.id}/versions`}>
          Release history
        </NextLink>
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
          disabled={isDeploying || !data.site.needsDeploy}
          onClick={() => {
            deploy({ id: data.site.id });
          }}
          variant="default"
        >
          Deploy
        </Button>
      </PageHeader>
      <div className="mb-8 flex flex-col gap-4">
        {reportedStatus ? (
          <>
            <AgentStatusCard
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
            <AgentPeerTable peers={reportedStatus.peers} />
          </>
        ) : (
          <AgentSetupCard
            agentEndpointSet={agentEndpointSet}
            enrolled={enrolled}
            interfaceName={data.site.interfaceName}
            siteId={data.site.id}
            siteName={data.site.name}
          />
        )}
      </div>
      <ConfigDiff leftLabel="Deployed" newValue={data.config} oldValue={data.deployedConfig} rightLabel="Generated" />
      <section className="mt-8">
        <h2 className="mb-3">Releases</h2>
        <ReleaseList releases={releases} />
      </section>
    </>
  );
};
