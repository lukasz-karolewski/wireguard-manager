"use client";

import { ArrowDownTrayIcon } from "@heroicons/react/24/outline";
import { QRCodeSVG } from "qrcode.react";
import { type FC, useState } from "react";
import { toast } from "react-hot-toast";

import { ClientConfigType } from "~/server/utils/types";
import type { RouterOutputs } from "~/trpc/shared";
import { downloadConfigBundle } from "~/utils";
import { Button } from "../ui/button";
import FormField from "../ui/form-field";
import { Select } from "../ui/select";

type Traffic = "all" | "local";
type Dns = "device" | "pihole" | "site";

const CONFIG_TYPES: Record<Traffic, Record<Dns, ClientConfigType>> = {
  all: {
    device: ClientConfigType.allTraffic,
    pihole: ClientConfigType.allTrafficPiholeDNS,
    site: ClientConfigType.allTrafficDNS,
  },
  local: {
    device: ClientConfigType.localOnly,
    pihole: ClientConfigType.localOnlyPiholeDNS,
    site: ClientConfigType.localOnlyDNS,
  },
};

const DNS_LABELS: Record<Dns, string> = {
  device: "Keep the device's own",
  pihole: "Pi-hole on the site",
  site: "The site's DNS server",
};

/** WireGuard apps name the tunnel after the file and accept at most 15 letters, digits and _=+.- */
function tunnelName(siteName: string): string {
  const name = siteName
    .toLowerCase()
    .replaceAll(/[^a-z0-9_=+.-]+/g, "-")
    .slice(0, 15)
    .replaceAll(/^-+|-+$/g, "");
  return name || "wg";
}

function download(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/octet-stream" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

interface Props {
  clientId: number;
  configs: RouterOutputs["client"]["get"]["configs"];
}

/** Builds the one config a device needs from three plain choices, as a QR code to scan or a file to import. */
export const ClientConfigPicker: FC<Props> = ({ clientId, configs }) => {
  const [siteId, setSiteId] = useState(() => (configs.find(({ site }) => site.isDefault) ?? configs[0])?.site.id);
  const [traffic, setTraffic] = useState<Traffic>("local");
  const [preferredDns, setDns] = useState<Dns>("device");

  // The chosen site can disappear when the client is removed from it.
  const selected = configs.find(({ site }) => site.id === siteId) ?? configs[0];
  if (!selected) return null;

  const configFor = (option: Dns) => selected.configs.find(({ type }) => type === CONFIG_TYPES[traffic][option])?.value;
  const dnsOptions = (["device", "site", "pihole"] as const).filter((option) => configFor(option) !== undefined);
  const dns = dnsOptions.includes(preferredDns) ? preferredDns : "device";
  const config = configFor(dns) ?? "";
  const filename = `${tunnelName(selected.site.name)}.conf`;

  return (
    <div className="grid gap-6 sm:grid-cols-[minmax(0,1fr)_auto]">
      <div className="flex min-w-0 flex-col gap-4">
        <FormField label="Connect through">
          <Select onChange={(event) => setSiteId(Number(event.target.value))} value={selected.site.id}>
            {configs.map(({ site }) => (
              <option key={site.id} value={site.id}>
                {site.name}
              </option>
            ))}
          </Select>
        </FormField>
        <FormField label="Send through the VPN">
          <Select onChange={(event) => setTraffic(event.target.value as Traffic)} value={traffic}>
            <option value="local">Only traffic to the site and VPN networks</option>
            <option value="all">All traffic</option>
          </Select>
        </FormField>
        {dnsOptions.length > 1 ? (
          <FormField label="DNS">
            <Select onChange={(event) => setDns(event.target.value as Dns)} value={dns}>
              {dnsOptions.map((option) => (
                <option key={option} value={option}>
                  {DNS_LABELS[option]}
                </option>
              ))}
            </Select>
          </FormField>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => download(filename, config)} variant="secondary">
            <ArrowDownTrayIcon />
            Download {filename}
          </Button>
          <Button
            onClick={() => {
              void navigator.clipboard.writeText(config);
              toast.success("Copied to clipboard");
            }}
            variant="ghost"
          >
            Copy config
          </Button>
        </div>
        <div className="flex flex-col gap-2">
          <p className="text-ink-muted text-label">Or get every traffic and DNS variant in one zip</p>
          <div className="flex flex-wrap gap-2">
            <Button
              onClick={() => {
                void downloadConfigBundle(clientId, selected.site.id);
              }}
              variant="secondary"
            >
              <ArrowDownTrayIcon />
              {selected.site.name} (.zip)
            </Button>
            {configs.length > 1 ? (
              <Button
                onClick={() => {
                  void downloadConfigBundle(clientId);
                }}
                variant="secondary"
              >
                <ArrowDownTrayIcon />
                All {configs.length} sites (.zip)
              </Button>
            ) : null}
          </div>
        </div>
        <details>
          <summary className="cursor-pointer font-medium text-ink-muted text-label hover:text-ink">
            Show config text
          </summary>
          <pre className="mt-3 overflow-x-auto rounded-md bg-surface-2 p-3 font-mono text-caption leading-5">
            {config}
          </pre>
        </details>
      </div>
      <figure className="flex flex-col items-center gap-2">
        {/* Dark-on-white in both themes so phone cameras can read it. */}
        <div className="rounded-md border border-border bg-white p-3">
          <QRCodeSVG size={220} title={`QR code for ${selected.site.name}`} value={config} />
        </div>
        <figcaption className="text-caption text-ink-muted">Scan with the WireGuard app</figcaption>
      </figure>
    </div>
  );
};
