import type { FC } from "react";
import type { ClientConfigType } from "~/server/utils/types";
import WgConfig from "./WgConfig";

interface ConfigGridProps {
  clientName: string;
  configs: { type: ClientConfigType; value: string }[];
  show: "config" | "qr";
}

export const ConfigGrid: FC<ConfigGridProps> = ({ clientName, configs, show }) => {
  return (
    <div className="border-t border-border bg-surface-2 p-5">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {configs.map((config) => (
          <WgConfig clientName={clientName} config={config} key={config.type} show={show} />
        ))}
      </div>
    </div>
  );
};
