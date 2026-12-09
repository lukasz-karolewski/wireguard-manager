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

  const { isPending: isPosting, mutate } = api.settings.set_wg_network.useMutation({
    onError: (error) => {
      toast.error(error.message);
    },
    onSuccess: () => {
      router.refresh();
      toast.success("Saved");
    },
  });

  return (
    <form
      action={(formData: FormData) => {
        const wgNetwork = formData.get("wg_network");
        if (!wgNetwork || typeof wgNetwork !== "string") {
          toast.error("Network value is required");
          return;
        }
        mutate({ value: wgNetwork });
      }}
      className="flex flex-col gap-6"
    >
      <FormField
        help="A /16 network shared by all sites. Each site gets a /24 from it, e.g. 10.10.0.0/16"
        label="WireGuard network"
      >
        <Input className="font-mono" defaultValue={settings.wg_network} id="wg_network" name="wg_network" type="text" />
      </FormField>
      <div className="flex justify-end">
        <Button disabled={isPosting} type="submit">
          {isPosting ? "Saving…" : "Save"}
        </Button>
      </div>
    </form>
  );
};
