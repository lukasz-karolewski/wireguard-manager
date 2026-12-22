"use client";

import type { FC, ReactNode } from "react";
import { toast } from "react-hot-toast";

import type { RouterOutputs } from "~/trpc/shared";
import { Button } from "../ui/button";
import { cardClassName } from "../ui/card";

/** The addresses that define a site: how to reach it and what it exposes. */
export const SiteNetworkCard: FC<{ site: RouterOutputs["site"]["get"]["site"] }> = ({ site }) => (
  <dl className={`${cardClassName} divide-y divide-border`}>
    <Row label="Endpoint">{site.endpointAddress}</Row>
    <Row label="Tunnel network">{site.assignedNetwork}</Row>
    <Row label="Local networks">
      {site.localAddresses ? (
        site.localAddresses.split(",").map((network) => (
          <span className="block" key={network}>
            {network.trim()}
          </span>
        ))
      ) : (
        <span className="font-sans text-ink-muted">None shared</span>
      )}
    </Row>
    {site.DNS ? <Row label="DNS">{site.DNS}</Row> : null}
    {site.piholeDNS ? <Row label="Pi-hole">{site.piholeDNS}</Row> : null}
    <Row label="Interface">
      {site.interfaceName}, port {site.listenPort}
    </Row>
    <Row label="Public key">
      {site.publicKey ? (
        <span className="flex min-w-0 items-center justify-end gap-1">
          <span className="truncate" title={site.publicKey}>
            {site.publicKey}
          </span>
          <Button
            aria-label="Copy public key"
            className="-my-1.5 -mr-2 px-2"
            onClick={() => {
              void navigator.clipboard.writeText(site.publicKey ?? "");
              toast.success("Copied to clipboard");
            }}
            size="sm"
            variant="ghost"
          >
            Copy
          </Button>
        </span>
      ) : (
        <span className="font-sans text-ink-muted">Set when the agent enrolls</span>
      )}
    </Row>
  </dl>
);

const Row: FC<{ children: ReactNode; label: string }> = ({ children, label }) => (
  <div className="flex items-baseline justify-between gap-4 px-4 py-2.5">
    <dt className="shrink-0 text-ink-muted text-label">{label}</dt>
    <dd className="min-w-0 break-words text-right font-mono text-caption text-ink leading-5">{children}</dd>
  </div>
);
