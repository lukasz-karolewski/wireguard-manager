"use client";
import NiceModal, { useModal } from "@ebay/nice-modal-react";
import { useState } from "react";
import { type SubmitHandler, useForm } from "react-hook-form";
import { toast } from "react-hot-toast";

import { api } from "~/trpc/react";
import type { RouterOutputs } from "~/trpc/shared";
import { zodErrorsToString } from "~/utils";

import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import FormField from "../ui/form-field";
import Modal, { ModalBody, ModalFooter } from "../ui/modal";
import { Textarea } from "../ui/textarea";

type Mode = "enroll" | "rotate";
type EnrollResult = Partial<RouterOutputs["agent"]["enroll"]> & { command: string };

interface Props {
  /** `enroll` asks for the site's public key; `rotate` issues a new credential straight away. */
  mode: Mode;
  siteId: number;
  siteName: string;
}

interface FormValues {
  confirmRekey: boolean;
  publicKey: string;
}

/**
 * Enrolls a site's agent from the public key the installer printed (or rotates its credential), then shows
 * the one-shot `wg-agent enroll <bundle>` command. The credential only exists in this command, so it is
 * shown once and never again.
 */
export const EnrollAgentModal = NiceModal.create<Props>(({ mode, siteId, siteName }) => {
  const modal = useModal();
  const [result, setResult] = useState<EnrollResult | null>(null);
  const [keyMismatch, setKeyMismatch] = useState(false);
  const { formState, handleSubmit, register } = useForm<FormValues>({
    defaultValues: { confirmRekey: false, publicKey: "" },
  });

  const onError = (error: { data?: null | { code?: string }; message: string }) => {
    if (error.data?.code === "CONFLICT") setKeyMismatch(true);
    toast.error(zodErrorsToString(error) || error.message);
  };
  const enroll = api.agent.enroll.useMutation({ onError, onSuccess: setResult });
  const rotate = api.agent.rotateCredential.useMutation({ onError, onSuccess: setResult });

  const close = () => {
    modal.resolve(result);
    modal.remove();
  };

  const onSubmit: SubmitHandler<FormValues> = ({ confirmRekey, publicKey }) => {
    if (mode === "rotate") {
      rotate.mutate({ siteId });
    } else {
      enroll.mutate({ confirmRekey: keyMismatch && confirmRekey, publicKey: publicKey.trim(), siteId });
    }
  };

  const isPending = enroll.isPending || rotate.isPending;
  const title = mode === "rotate" ? `Rotate agent credential: ${siteName}` : `Enroll agent: ${siteName}`;

  return (
    <Modal className="w-full max-w-2xl" onClose={close} open={modal.visible} title={title}>
      {result ? (
        <>
          <ModalBody className="flex flex-col gap-4 text-body">
            <p className="text-ink-muted">
              Run this on <strong className="font-semibold text-ink">{siteName}</strong> as root. It contains the
              agent&apos;s credential and is shown only once.
            </p>
            <pre className="max-h-48 overflow-auto rounded-md border border-border bg-surface-2 p-3 font-mono text-caption break-all whitespace-pre-wrap">
              {result.command}
            </pre>
            {result.sitesNeedingRedeploy?.length ? (
              <div className="rounded-md border border-warning/40 bg-warning/10 p-3 text-label">
                <p className="font-medium text-ink">The site was re-keyed. Redeploy these sites:</p>
                <ul className="mt-1 list-disc pl-5 text-ink-muted">
                  {result.sitesNeedingRedeploy.map((site) => (
                    <li key={site.id}>{site.name}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </ModalBody>
          <ModalFooter className="justify-end">
            <Button onClick={close} variant="ghost">
              Done
            </Button>
            <Button
              onClick={() => {
                void navigator.clipboard.writeText(result.command);
                toast.success("Copied to clipboard");
              }}
            >
              Copy command
            </Button>
          </ModalFooter>
        </>
      ) : (
        <form onSubmit={handleSubmit(onSubmit)}>
          <ModalBody className="flex flex-col gap-4 text-body">
            {mode === "rotate" ? (
              <p className="text-ink-muted">
                The current credential stops working immediately. You&apos;ll get a new <code>wg-agent enroll</code>{" "}
                command to run on the site.
              </p>
            ) : (
              <>
                <FormField
                  error={formState.errors.publicKey ? "Paste the public key printed by the installer" : undefined}
                  help="Printed by the agent installer (install.sh, or install.sh --adopt for an existing site)."
                  label="Site public key"
                >
                  <Textarea
                    autoFocus={true}
                    placeholder="base64 WireGuard public key (44 characters)"
                    {...register("publicKey", { required: true })}
                  />
                </FormField>
                {keyMismatch ? (
                  <label className="flex items-start gap-3 rounded-md border border-warning/40 bg-warning/10 p-3">
                    <Checkbox className="mt-0.5" {...register("confirmRekey")} />
                    <span>
                      <span className="block text-label font-medium text-ink">Re-key this site</span>
                      <span className="block text-caption text-ink-muted">
                        The key doesn&apos;t match the site&apos;s current key. Replacing it means every other site must
                        be redeployed.
                      </span>
                    </span>
                  </label>
                ) : null}
              </>
            )}
          </ModalBody>
          <ModalFooter className="justify-end">
            <Button onClick={close} type="button" variant="ghost">
              Cancel
            </Button>
            <Button disabled={isPending} type="submit" variant={mode === "rotate" ? "destructive" : "default"}>
              {mode === "rotate" ? "Rotate credential" : "Enroll"}
            </Button>
          </ModalFooter>
        </form>
      )}
    </Modal>
  );
});
