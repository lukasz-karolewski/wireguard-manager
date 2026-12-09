import { Dialog, DialogPanel, DialogTitle, Transition } from "@headlessui/react";
import { XMarkIcon } from "@heroicons/react/24/outline";
import noop from "lodash/noop";
import { type FC, Fragment, type PropsWithChildren } from "react";

import { cn } from "~/lib/cn";

interface MyModalProps {
  className?: string;
  onClose: (shouldRefresh: boolean) => void;
  open: boolean;
  title: string;
}

const Modal: FC<PropsWithChildren<PropsWithChildren<MyModalProps>>> = ({
  children,
  className = "w-full",
  onClose = noop,
  open,
  title,
}) => {
  return (
    <Transition
      appear
      as={Fragment}
      enter="transition duration-150 ease-out"
      enterFrom="scale-95 opacity-0"
      enterTo="scale-100 opacity-100"
      leave="transition duration-100 ease-out"
      leaveFrom="scale-100 opacity-100"
      leaveTo="scale-95 opacity-0"
      show={open}
    >
      <Dialog
        className="fixed inset-0 z-50 flex items-center justify-center"
        onClose={() => {
          onClose(false);
        }}
      >
        <div aria-hidden="true" className="fixed inset-0 bg-black/40" />

        <div className="fixed inset-0 flex items-center justify-center p-4">
          <DialogPanel
            className={cn(
              "grid max-h-[calc(100dvh-2rem)] max-w-full grid-rows-[min-content_minmax(0,1fr)] overflow-hidden rounded-lg border border-border bg-surface-1 text-ink shadow-md",
              className,
            )}
          >
            <div className="flex items-start justify-between gap-4 px-6 pt-6 pb-2">
              <DialogTitle as="h2" className="text-heading font-semibold">
                {title}
              </DialogTitle>
              <button
                aria-label="Close"
                className="-mr-2 rounded-md p-1.5 text-ink-muted transition-colors hover:bg-surface-2 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                onClick={() => {
                  onClose(false);
                }}
                type="button"
              >
                <XMarkIcon className="size-5" />
              </button>
            </div>
            <div className="overflow-y-auto">{children}</div>
          </DialogPanel>
        </div>
      </Dialog>
    </Transition>
  );
};

/** Modal body: padded content area. */
export const ModalBody: FC<PropsWithChildren<{ className?: string }>> = ({ children, className }) => (
  <div className={cn("px-6 pt-2 pb-6", className)}>{children}</div>
);

/** Modal footer on surface-2: secondary actions on the left, Cancel then the primary action on the right. */
export const ModalFooter: FC<PropsWithChildren<{ className?: string }>> = ({ children, className }) => (
  <div className={cn("flex items-center gap-2 border-t border-border bg-surface-2 px-4 py-3", className)}>
    {children}
  </div>
);

export default Modal;
