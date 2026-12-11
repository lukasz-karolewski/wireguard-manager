"use client";

import NiceModal from "@ebay/nice-modal-react";
import { useRouter } from "next/navigation";
import type { FC } from "react";
import { toast } from "react-hot-toast";

import { api } from "~/trpc/react";
import { Button } from "../ui/button";
import ConfirmModal from "./ConfirmModal";
import { EnrollAgentModal } from "./EnrollAgentModal";

interface SiteRef {
  siteId: number;
  siteName: string;
}

/** Opens the enroll / rotate dialog, then refreshes the page so the new enrollment state shows. */
function useShowEnrollModal({ siteId, siteName }: SiteRef) {
  const router = useRouter();
  return async (mode: "enroll" | "rotate") => {
    await NiceModal.show(EnrollAgentModal, { mode, siteId, siteName });
    router.refresh();
  };
}

interface EnrollButtonProps extends SiteRef {
  /** Enrollment is blocked until the Agent endpoint is set in Settings. */
  disabled?: boolean;
  label?: string;
  variant?: "ghost" | "secondary";
}

/** Opens the enrollment dialog, where the site's public key is exchanged for a `wg-agent enroll` command. */
export const EnrollAgentButton: FC<EnrollButtonProps> = ({
  disabled = false,
  label = "Enroll agent",
  siteId,
  siteName,
  variant = "secondary",
}) => {
  const showModal = useShowEnrollModal({ siteId, siteName });
  return (
    <Button
      disabled={disabled}
      onClick={() => {
        void showModal("enroll");
      }}
      size="sm"
      variant={variant}
    >
      {label}
    </Button>
  );
};

interface CredentialActionsProps extends SiteRef {
  /** Re-enroll and rotate need the Agent endpoint, which goes into the new bootstrap bundle. */
  agentEndpointSet: boolean;
  /** Also offer re-enrolling (with a new public key), for an agent that is already up and running. */
  showReEnroll?: boolean;
}

/** Re-enroll / rotate / revoke for a site whose agent holds an active credential. */
export const AgentCredentialActions: FC<CredentialActionsProps> = ({
  agentEndpointSet,
  showReEnroll = false,
  siteId,
  siteName,
}) => {
  const router = useRouter();
  const showModal = useShowEnrollModal({ siteId, siteName });

  const revoke = api.agent.revoke.useMutation({
    onError: (error) => {
      toast.error(error.message);
    },
    onSuccess: () => {
      toast.success("Agent credential revoked");
      router.refresh();
    },
  });

  return (
    <div className="flex flex-wrap items-center gap-2">
      {showReEnroll ? (
        <EnrollAgentButton
          disabled={!agentEndpointSet}
          label="Re-enroll"
          siteId={siteId}
          siteName={siteName}
          variant="ghost"
        />
      ) : null}
      <Button
        disabled={!agentEndpointSet}
        onClick={() => {
          void showModal("rotate");
        }}
        size="sm"
        variant="ghost"
      >
        Rotate credential
      </Button>
      <Button
        disabled={revoke.isPending}
        onClick={async () => {
          await NiceModal.show(ConfirmModal, {
            actionName: "Revoke",
            message: (
              <p>
                The agent on <strong>{siteName}</strong> is disconnected and can&apos;t fetch configs until you rotate
                its credential or re-enroll it.
              </p>
            ),
            title: "Revoke agent credential?",
          });
          revoke.mutate({ siteId });
        }}
        size="sm"
        variant="danger"
      >
        Revoke
      </Button>
    </div>
  );
};
