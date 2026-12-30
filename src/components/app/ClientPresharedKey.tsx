"use client";

import NiceModal from "@ebay/nice-modal-react";
import { useRouter } from "next/navigation";
import type { FC } from "react";
import { toast } from "react-hot-toast";

import { api } from "~/trpc/react";
import { Button } from "../ui/button";
import { Disclosure } from "../ui/disclosure";
import ConfirmModal from "./ConfirmModal";

interface Props {
  client: { id: number; name: string; presharedKey: null | string };
}

/** Whether a client's connections use a preshared key, and the actions to change that. */
export const ClientPresharedKey: FC<Props> = ({ client }) => {
  const router = useRouter();
  const hasKey = client.presharedKey !== null;
  const { isPending, mutate } = api.client.setPresharedKey.useMutation({
    onError: (error) => {
      toast.error(error.message);
    },
    onSuccess: () => {
      toast.success("Saved. Deploy the client's sites and set up the device again.");
      router.refresh();
    },
  });

  const change = async (action: "generate" | "remove") => {
    const verb = action === "remove" ? "Remove" : hasKey ? "Replace" : "Add";
    await NiceModal.show(ConfirmModal, {
      actionName: `${verb} key`,
      destructive: action === "remove",
      message: (
        <p>
          <strong>{client.name}</strong> can&apos;t connect to a site again until you deploy that site and import the
          new config on the device.
        </p>
      ),
      title: `${verb} ${hasKey ? "the" : "a"} preshared key?`,
    });
    mutate({ action, id: client.id });
  };

  return (
    <Disclosure
      description={hasKey ? "On. Extra protection against future quantum computers." : "Off"}
      title="Preshared key"
    >
      <div className="flex flex-col items-start gap-3 text-label">
        <p>
          A secret shared by the device and its sites, mixed into WireGuard&apos;s encryption. It helps keep traffic
          recorded today private if a quantum computer later breaks the public keys.
        </p>
        <div className="flex gap-2">
          <Button disabled={isPending} onClick={() => void change("generate")} size="sm" variant="secondary">
            {hasKey ? "Replace key" : "Add key"}
          </Button>
          {hasKey ? (
            <Button disabled={isPending} onClick={() => void change("remove")} size="sm" variant="ghost">
              Remove
            </Button>
          ) : null}
        </div>
      </div>
    </Disclosure>
  );
};
