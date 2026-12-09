"use client";

import NiceModal from "@ebay/nice-modal-react";
import { PlusIcon } from "@heroicons/react/24/outline";
import { useRouter } from "next/navigation";
import type { FC } from "react";

import { Button, type ButtonProps } from "~/components/ui/button";

import { AddEditSiteModal } from "./AddEditSiteModal";

export const AddSiteButton: FC<Pick<ButtonProps, "variant">> = ({ variant }) => {
  const router = useRouter();

  async function showAddSiteModal() {
    await NiceModal.show(AddEditSiteModal);
    router.refresh();
  }

  return (
    <Button onClick={showAddSiteModal} variant={variant}>
      <PlusIcon />
      Add site
    </Button>
  );
};
