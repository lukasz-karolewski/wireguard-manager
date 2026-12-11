"use client";

import { useRouter } from "next/navigation";
import type { FC } from "react";
import { toast } from "react-hot-toast";

import { Button } from "~/components/ui/button";
import FormField from "~/components/ui/form-field";
import { Input } from "~/components/ui/input";
import { api } from "~/trpc/react";
import type { RouterOutputs } from "~/trpc/shared";

interface GlobalSettingsFormProps {
  settings: RouterOutputs["settings"]["getAllSettings"];
}

export const GlobalSettingsForm: FC<GlobalSettingsFormProps> = ({ settings }) => {
  const router = useRouter();

  const setWgNetwork = api.settings.set_wg_network.useMutation();
  const setAgentEndpoint = api.settings.set_agent_endpoint.useMutation();
  const isPosting = setWgNetwork.isPending || setAgentEndpoint.isPending;

  return (
    <form
      action={async (formData: FormData) => {
        const wgNetwork = formData.get("wg_network");
        const agentEndpoint = formData.get("agent_endpoint");
        if (!wgNetwork || typeof wgNetwork !== "string") {
          toast.error("Network value is required");
          return;
        }
        try {
          await setWgNetwork.mutateAsync({ value: wgNetwork });
          if (typeof agentEndpoint === "string" && agentEndpoint.trim()) {
            await setAgentEndpoint.mutateAsync({ value: agentEndpoint.trim() });
          }
          router.refresh();
          toast.success("Saved");
        } catch (error) {
          toast.error(error instanceof Error ? error.message : "Failed to save");
        }
      }}
      className="flex flex-col gap-6"
    >
      <FormField
        help="A /16 network shared by all sites. Each site gets a /24 from it, e.g. 10.10.0.0/16"
        label="WireGuard network"
      >
        <Input className="font-mono" defaultValue={settings.wg_network} id="wg_network" name="wg_network" type="text" />
      </FormField>
      <FormField
        help="URL site agents use to reach this server through the tunnel, e.g. http://10.10.1.1:8888. Required before enrolling agents."
        label="Agent endpoint"
      >
        <Input
          className="font-mono"
          defaultValue={settings.agent_endpoint}
          id="agent_endpoint"
          name="agent_endpoint"
          placeholder="http://<hub-tunnel-ip>:8888"
          type="text"
        />
      </FormField>
      <div className="flex justify-end">
        <Button disabled={isPosting} type="submit">
          {isPosting ? "Saving…" : "Save"}
        </Button>
      </div>
    </form>
  );
};
