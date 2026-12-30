import NiceModal, { useModal } from "@ebay/nice-modal-react";
import { useRouter } from "next/navigation";
import { type SubmitHandler, useForm } from "react-hook-form";
import { toast } from "react-hot-toast";

import ConfirmModal from "~/components/app/ConfirmModal";
import { Button } from "~/components/ui/button";
import Modal, { ModalBody, ModalFooter } from "~/components/ui/modal";
import type { Client } from "~/generated/prisma/client";
import { api } from "~/trpc/react";
import type { RouterInputs } from "~/trpc/shared";
import { zodErrorsToString } from "~/utils";

import FormField from "../ui/form-field";
import { Input } from "../ui/input";
import { Select } from "../ui/select";

type FormValues = RouterInputs["client"]["create"];

interface Props {
  client?: RouterInputs["client"]["update"];
}

export function mapClientForEdit(client: Client): RouterInputs["client"]["update"] {
  return {
    email: client.email ?? undefined,
    id: client.id,
    name: client.name,
    ownerId: client.ownerId,
    private_key: client.privateKey,
  };
}

export const AddEditClientModal = NiceModal.create<Props>(({ client }) => {
  const modal = useModal();
  const isAdd = !client;
  const router = useRouter();

  // Fetch all users for owner selection
  const { data: users } = api.user.getAllUsers.useQuery();

  const {
    formState: { errors },
    handleSubmit,
    register,
  } = useForm<FormValues>({
    defaultValues: isAdd ? {} : { ...client },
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

  const { mutate: create } = api.client.create.useMutation(options);
  const { mutate: update } = api.client.update.useMutation(options);
  const { mutateAsync: remove } = api.client.remove.useMutation({
    onSuccess: () => {
      toast.success("Deleted");
    },
  });

  const onSubmit: SubmitHandler<FormValues> = (data) => {
    data.siteIds = data.siteIds?.map(Number);
    if (isAdd) {
      create(data);
    } else {
      update({ id: client.id, ...data });
    }
  };

  return (
    <Modal
      className="w-full max-w-lg"
      onClose={() => {
        modal.remove();
      }}
      open={modal.visible}
      title={isAdd ? "Add client" : "Edit client"}
    >
      <form onSubmit={handleSubmit(onSubmit)}>
        <ModalBody className="flex flex-col gap-4">
          <FormField help="We suggest <username>-<device>, e.g. john-iphone" label="Name">
            <Input type="text" {...register("name", { required: true })} />
          </FormField>
          <FormField help="Select the user who will own this client" label="Owner">
            <Select {...register("ownerId")}>
              <option value="">Default (current user)</option>
              {users?.map((user) => (
                <option key={user.id} value={user.id}>
                  {user.name ?? user.email}
                </option>
              ))}
            </Select>
          </FormField>
          <FormField
            error={errors.private_key?.message}
            help={
              isAdd
                ? "Optional. Leave empty to generate new keys. With your own key, the client starts without a preshared key."
                : "Optional. Leave empty to generate a new key."
            }
            label="Private key"
          >
            <Input
              aria-invalid={errors.private_key ? true : undefined}
              className="font-mono"
              {...register("private_key", { required: false })}
            />
          </FormField>
        </ModalBody>
        <ModalFooter>
          {!isAdd && (
            <Button
              onClick={async (e) => {
                e.preventDefault();
                await NiceModal.show(ConfirmModal, {
                  actionName: "Remove client",
                  message: (
                    <>
                      <p>
                        <strong>{client.name}</strong> will be deleted with its keys, and devices using its config will
                        no longer connect.
                      </p>
                      <p>This cannot be undone.</p>
                    </>
                  ),
                  title: `Remove client ${client.name}?`,
                });
                await remove({ id: client.id });
                modal.resolve();
                modal.remove();
                router.push("/");
              }}
              type="button"
              variant="danger"
            >
              Remove client
            </Button>
          )}
          <div className="ml-auto flex gap-2">
            <Button onClick={modal.remove} type="button" variant="ghost">
              Cancel
            </Button>
            <Button type="submit">{isAdd ? "Add client" : "Save changes"}</Button>
          </div>
        </ModalFooter>
      </form>
    </Modal>
  );
});
