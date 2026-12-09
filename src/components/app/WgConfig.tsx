import { ArrowDownTrayIcon } from "@heroicons/react/24/outline";
import { QRCodeSVG } from "qrcode.react";
import type { FC } from "react";

import { Button } from "~/components/ui/button";
import { type ClientConfigType, clientConfigToString } from "~/server/utils/types";

interface WgConfigProps {
  clientName: string;
  config: { type: ClientConfigType; value: string };
  show: "config" | "qr";
}

function download(filename: string, text: string) {
  const element = document.createElement("a");
  element.setAttribute("href", `data:text/plain;charset=utf-8,${encodeURIComponent(text)}`);
  element.setAttribute("download", filename);
  element.style.display = "none";
  document.body.append(element);
  element.click();
  element.remove();
}

const WgConfig: FC<WgConfigProps> = ({ clientName, config, show }) => {
  const filename = `${clientName}-${config.type}.conf`;
  return (
    <div className="overflow-hidden rounded-md border border-border bg-surface-1">
      <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-2">
        <h4 className="text-label font-medium text-ink">{clientConfigToString(config.type)}</h4>
        <Button
          aria-label={`Download ${filename}`}
          onClick={() => {
            download(filename, config.value);
          }}
          size="icon-sm"
          title={`Download ${filename}`}
          variant="ghost"
        >
          <ArrowDownTrayIcon />
        </Button>
      </div>
      <div className="flex min-h-[200px] items-center justify-center p-4">
        {show === "config" && (
          <pre className="w-full overflow-x-auto rounded-sm border border-border bg-surface-2 p-3 font-mono text-caption leading-5 text-ink">
            {config.value}
          </pre>
        )}
        {show === "qr" && (
          // QR codes stay dark-on-white in both themes so phone cameras can read them.
          <div className="rounded-md bg-white p-3">
            <QRCodeSVG size={180} value={config.value} />
          </div>
        )}
      </div>
    </div>
  );
};

export default WgConfig;
