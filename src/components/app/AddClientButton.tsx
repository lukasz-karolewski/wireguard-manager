"use client";

import NiceModal from "@ebay/nice-modal-react";
import { PlusIcon } from "@heroicons/react/24/outline";
import { useRouter } from "next/navigation";
import type { FC } from "react";

import { Button, type ButtonProps } from "~/components/ui/button";

import { AddEditClientModal } from "./AddEditClientModal";

export const AddClientButton: FC<Pick<ButtonProps, "variant">> = ({ variant }) => {
  const router = useRouter();

  async function showAddClientModal() {
    await NiceModal.show(AddEditClientModal);
    router.refresh();
  }

  return (
    <Button onClick={showAddClientModal} variant={variant}>
      <PlusIcon />
      Add client
    </Button>
  );
};
