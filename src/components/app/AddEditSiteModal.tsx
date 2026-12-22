"use client";
import NiceModal, { useModal } from "@ebay/nice-modal-react";
import { useRouter } from "next/navigation";
import { type SubmitHandler, useForm } from "react-hook-form";
import { toast } from "react-hot-toast";

import ConfirmModal from "~/components/app/ConfirmModal";
import type { Site } from "~/generated/prisma/client";
import { api } from "~/trpc/react";
import type { RouterInputs } from "~/trpc/shared";
import { zodErrorsToString } from "~/utils";

import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import FormField from "../ui/form-field";
import { Input } from "../ui/input";
import Modal, { ModalBody, ModalFooter } from "../ui/modal";
import { Textarea } from "../ui/textarea";

type FormValues = RouterInputs["site"]["create"];

interface Props {
  /** The site has an enrolled agent, which owns its key: re-keying goes through enrollment, not this form. */
  keyManagedByAgent?: boolean;
  site?: RouterInputs["site"]["update"];
}

export function mapSiteForEdit(site: Omit<Site, "privateKey">): RouterInputs["site"]["update"] {
  return {
    dns: site.DNS ?? undefined,
    dns_pihole: site.piholeDNS ?? undefined,
    endpointAddress: site.endpointAddress,
    id: site.id,
    interface_name: site.interfaceName,
    listenPort: site.listenPort,
    localAddresses: site.localAddresses,
    name: site.name,
    postDown: site.postDown ?? undefined,
    postUp: site.postUp ?? undefined,
    public_key: site.publicKey ?? undefined,
  };
}

export const AddEditSiteModal = NiceModal.create<Props>(({ keyManagedByAgent = false, site }) => {
  const modal = useModal();
  const isAdd = !site;
  const router = useRouter();

  const { handleSubmit, register } = useForm<FormValues>({
    defaultValues: isAdd
      ? { interface_name: "wg0", listenPort: 51_820 }
      : {
          ...site,
        },
  });

  const options = {
    onError: (error: unknown) => {
      const errorMessage = zodErrorsToString(error);
      if (errorMessage) toast.error(errorMessage);
      else toast.error("Failed to save");
    },
    onSuccess: () => {
      toast.success("Saved");
      modal.resolve();
      modal.remove();
    },
  };
  const { mutate: create } = api.site.create.useMutation(options);
  const { mutate: update } = api.site.update.useMutation(options);
  const { mutateAsync: remove } = api.site.remove.useMutation({
    onSuccess: () => {
      toast.success("Deleted");
    },
  });

  const onSubmit: SubmitHandler<FormValues> = (data, _event) => {
    if (isAdd) {
      create(data);
    } else {
      update(data);
    }
  };

  return (
    <Modal
      className="w-full max-w-2xl"
      onClose={() => {
        modal.remove();
      }}
      open={modal.visible}
      title={isAdd ? "Add site" : "Edit site"}
    >
      <form onSubmit={handleSubmit(onSubmit)}>
        <ModalBody className="flex flex-col gap-6">
          <Fieldset title="App options">
            <FormField label="Name">
              <Input type="text" {...register("name", { required: true })} />
            </FormField>

            <FormField help="Used to assign the site's /24 network. Can't be changed later." label="Site ID">
              <Input
                disabled={!isAdd}
                max={255}
                min={1}
                type="number"
                {...register("id", { max: 255, min: 1, required: true, valueAsNumber: true })}
              />
            </FormField>
            <FormField
              help="WireGuard interface on the site, e.g. wg0 (/etc/wireguard/wg0.conf)"
              label="Interface name"
            >
              <Input className="font-mono" {...register("interface_name", { required: false })} />
            </FormField>

            <label className="flex items-start gap-3">
              <Checkbox className="mt-0.5" {...register("markAsDefault", { required: false })} />
              <span>
                <span className="block text-label font-medium text-ink">Mark as default site</span>
                <span className="block text-caption text-ink-muted">
                  Clients show the config for this site by default
                </span>
              </span>
            </label>
          </Fieldset>

          <Fieldset title="Interface">
            <FormField label="Listen port">
              <Input
                type="number"
                {...register("listenPort", {
                  max: 65_535,
                  min: 1024,
                  required: false,
                  valueAsNumber: true,
                })}
              />
            </FormField>

            <FormField
              help={
                keyManagedByAgent
                  ? "Set by the site's agent. To re-key, enroll the agent again with its new key."
                  : "Usually left empty: the site keeps its own private key and enrolling its agent sets this."
              }
              label="Public key"
            >
              <Input
                className="font-mono"
                disabled={keyManagedByAgent}
                {...register("public_key", { required: false })}
              />
            </FormField>

            <FormField help="Each line runs as a separate PostUp command." label="PostUp script">
              <Textarea {...register("postUp", { required: false })} />
            </FormField>

            <FormField help="Each line runs as a separate PostDown command." label="PostDown script">
              <Textarea {...register("postDown", { required: false })} />
            </FormField>
          </Fieldset>

          <Fieldset title="Peer options">
            <FormField help="External IP or DNS name with port, where clients connect" label="Endpoint">
              <Input className="font-mono" {...register("endpointAddress", { required: true })} />
            </FormField>
            <FormField
              help="Comma-separated local networks in CIDR notation to expose to other sites and clients, e.g. 192.168.1.0/24"
              label="Local networks"
            >
              <Input className="font-mono" {...register("localAddresses", { required: false })} />
            </FormField>

            <FormField help="Local DNS server clients can use" label="DNS IP">
              <Input className="font-mono" {...register("dns", { required: false })} />
            </FormField>

            <FormField help="Local Pi-hole instance clients can use" label="Pi-hole IP">
              <Input className="font-mono" {...register("dns_pihole", { required: false })} />
            </FormField>
          </Fieldset>
        </ModalBody>
        <ModalFooter>
          {!isAdd && (
            <Button
              onClick={async (e) => {
                e.preventDefault();
                await NiceModal.show(ConfirmModal, {
                  actionName: "Remove site",
                  message: (
                    <>
                      <p>
                        <strong>{site.name}</strong> will be deleted, and clients will no longer connect through it.
                      </p>
                      <p>This cannot be undone.</p>
                    </>
                  ),
                  title: `Remove site ${site.name}?`,
                });
                await remove({ id: site.id });
                modal.resolve();
                modal.remove();
                router.push("/sites");
              }}
              type="button"
              variant="danger"
            >
              Remove site
            </Button>
          )}
          <div className="ml-auto flex gap-2">
            <Button onClick={modal.remove} type="button" variant="ghost">
              Cancel
            </Button>
            <Button type="submit">{isAdd ? "Add site" : "Save changes"}</Button>
          </div>
        </ModalFooter>
      </form>
    </Modal>
  );
});

const Fieldset = ({ children, title }: { children: React.ReactNode; title: string }) => (
  <fieldset className="flex flex-col gap-4">
    <legend className="mb-3 w-full border-b border-border pb-2 text-label font-semibold text-ink">{title}</legend>
    {children}
  </fieldset>
);
