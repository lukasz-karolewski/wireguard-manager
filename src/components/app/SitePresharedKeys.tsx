"use client";

import NiceModal from "@ebay/nice-modal-react";
import { useRouter } from "next/navigation";
import type { FC } from "react";
import { toast } from "react-hot-toast";

import { api } from "~/trpc/react";
import type { RouterOutputs } from "~/trpc/shared";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Disclosure } from "../ui/disclosure";
import ConfirmModal from "./ConfirmModal";

type Link = RouterOutputs["site"]["get"]["presharedKeys"][number];

interface Props {
  links: Link[];
  site: { id: number; name: string };
}

const STATES = {
  off: { label: "Off", variant: "neutral" },
  on: { label: "On", variant: "success" },
  rolling_out: { label: "Not deployed yet", variant: "warning" },
} as const;

/** The preshared key of each link between this site and another one, and what is left to deploy for it. */
export const SitePresharedKeys: FC<Props> = ({ links, site }) => {
  const router = useRouter();
  const { isPending, mutate } = api.site.setPresharedKey.useMutation({
    onError: (error) => {
      toast.error(error.message);
    },
    onSuccess: () => {
      router.refresh();
    },
  });

  const change = async (link: Link, action: "generate" | "remove") => {
    const verb = action === "remove" ? "Remove" : link.hasKey ? "Replace" : "Add";
    await NiceModal.show(ConfirmModal, {
      actionName: `${verb} key`,
      destructive: action === "remove",
      message: (
        <>
          <p>
            Nothing changes until you deploy <strong>{site.name}</strong> and <strong>{link.name}</strong>, in the order
            shown here afterwards.
          </p>
          <p>Deploy both within two minutes: the link between them goes down until both have the change.</p>
        </>
      ),
      title: `${verb} ${link.hasKey ? "the" : "a"} preshared key with ${link.name}?`,
    });
    mutate({ action, id: site.id, peerId: link.id });
  };

  const on = links.filter((link) => link.state === "on").length;

  return (
    <Disclosure
      description={`Extra protection against future quantum computers. On for ${on} of ${links.length} links to other sites.`}
      title="Preshared keys"
    >
      <ul className="-my-3 divide-y divide-border">
        {links.map((link) => (
          <li className="flex flex-wrap items-center justify-between gap-3 py-3" key={link.id}>
            <div className="flex min-w-0 flex-col gap-1">
              <span className="flex min-w-0 items-center gap-2 text-ink text-label">
                <span className="truncate font-medium">{link.name}</span>
                <Badge variant={STATES[link.state].variant}>{STATES[link.state].label}</Badge>
              </span>
              {link.waitingFor.length > 0 ? (
                <span className="text-caption text-ink-muted">
                  {link.blocked
                    ? "On hold. Set the Agent endpoint in Global settings to the hub's tunnel address."
                    : `Deploy ${link.waitingFor.join(", then ")}.`}
                </span>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              <Button
                aria-label={`${link.hasKey ? "Replace" : "Add"} key for ${link.name}`}
                disabled={isPending}
                onClick={() => void change(link, "generate")}
                size="sm"
                variant="secondary"
              >
                {link.hasKey ? "Replace key" : "Add key"}
              </Button>
              {link.hasKey ? (
                <Button
                  aria-label={`Remove key for ${link.name}`}
                  disabled={isPending}
                  onClick={() => void change(link, "remove")}
                  size="sm"
                  variant="ghost"
                >
                  Remove
                </Button>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </Disclosure>
  );
};
