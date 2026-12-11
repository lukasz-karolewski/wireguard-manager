"use client";

import NiceModal from "@ebay/nice-modal-react";
import NextLink from "next/link";
import { useRouter } from "next/navigation";
import type { FC } from "react";
import { toast } from "react-hot-toast";

import { api } from "~/trpc/react";
import type { RouterOutputs } from "~/trpc/shared";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import ConfirmModal from "./ConfirmModal";
import { EnrollAgentModal } from "./EnrollAgentModal";

interface Props {
  /** Enrollment is blocked until the Agent endpoint is set in Settings. */
  agentEndpointSet: boolean;
  enrollment: RouterOutputs["agent"]["getEnrollment"];
  siteId: number;
  siteName: string;
}

/** Enroll / rotate / revoke actions for a site's agent. */
export const AgentEnrollmentControls: FC<Props> = ({ agentEndpointSet, enrollment, siteId, siteName }) => {
  const router = useRouter();
  const isActive = enrollment !== null && enrollment.revokedAt === null;

  const revoke = api.agent.revoke.useMutation({
    onError: (error) => {
      toast.error(error.message);
    },
    onSuccess: () => {
      toast.success("Agent credential revoked");
      router.refresh();
    },
  });

  const showModal = async (mode: "enroll" | "rotate") => {
    await NiceModal.show(EnrollAgentModal, { mode, siteId, siteName });
    router.refresh();
  };

  if (!agentEndpointSet) {
    return (
      <p className="text-caption text-ink-muted">
        Set the{" "}
        <NextLink className="text-accent underline-offset-4 hover:underline" href="/global-settings">
          Agent endpoint
        </NextLink>{" "}
        in Settings to enroll an agent.
      </p>
    );
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-label font-medium text-ink">Agent</span>
      {isActive ? (
        <Badge variant="success">Enrolled</Badge>
      ) : enrollment ? (
        <Badge variant="danger">Revoked</Badge>
      ) : (
        <Badge>Not enrolled</Badge>
      )}
      <Button
        onClick={() => {
          void showModal("enroll");
        }}
        size="sm"
        variant={isActive ? "ghost" : "secondary"}
      >
        {enrollment ? "Re-enroll" : "Enroll agent"}
      </Button>
      {enrollment ? (
        <Button
          onClick={() => {
            void showModal("rotate");
          }}
          size="sm"
          variant="ghost"
        >
          Rotate credential
        </Button>
      ) : null}
      {isActive ? (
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
      ) : null}
    </div>
  );
};
