import NiceModal, { useModal } from "@ebay/nice-modal-react";
import type React from "react";

import { Button } from "~/components/ui/button";
import Modal, { ModalBody, ModalFooter } from "~/components/ui/modal";

interface Props {
  actionName: string;
  /** Destructive actions (the default) get a danger button; reversible ones get the accent. */
  destructive?: boolean;
  message: React.ReactNode;
  title: string;
}

const ConfirmModal = NiceModal.create<Props>(({ actionName, destructive = true, message, title }) => {
  const modal = useModal();

  return (
    <Modal
      className="w-full max-w-md"
      onClose={() => {
        modal.remove();
      }}
      open={modal.visible}
      title={title}
    >
      <ModalBody className="flex flex-col gap-2 text-body text-ink-muted [&_strong]:font-semibold [&_strong]:text-ink">
        {message}
      </ModalBody>
      <ModalFooter className="justify-end">
        <Button autoFocus={true} onClick={modal.remove} variant="ghost">
          Cancel
        </Button>
        <Button
          onClick={() => {
            modal.resolve();
            modal.remove();
          }}
          variant={destructive ? "destructive" : "default"}
        >
          {actionName}
        </Button>
      </ModalFooter>
    </Modal>
  );
});

export default ConfirmModal;
