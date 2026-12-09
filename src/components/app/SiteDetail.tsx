"use client";

import NiceModal from "@ebay/nice-modal-react";
import NextLink from "next/link";
import { useRouter } from "next/navigation";
import type { FC } from "react";
import { toast } from "react-hot-toast";

import { api } from "~/trpc/react";
import type { RouterOutputs } from "~/trpc/shared";
import { Badge } from "../ui/badge";
import { Button, buttonVariants } from "../ui/button";
import { InfoCard } from "../ui/info-card";
import PageHeader from "../ui/page-header";
import { AddEditSiteModal, mapSiteForEdit } from "./AddEditSiteModal";
import { ConfigDiff } from "./ConfigDiff";

interface SiteDetailProps {
  data: RouterOutputs["site"]["get"];
}

export const SiteDetail: FC<SiteDetailProps> = ({ data }) => {
  const router = useRouter();
  const { data: writeCheck } = api.site.needsWrite.useQuery({ id: data.site.id });

  const refresh = () => {
    router.refresh();
  };

  const { isPending: isPosting, mutate: writeConfig } = api.site.writeSiteConfigToDisk.useMutation({
    onError: (err) => {
      toast.error(err.message);
    },
    onSuccess: (ret) => {
      switch (ret) {
        case "no_changes": {
          toast.success("Config is identical, no changes were made");
          break;
        }
        case "written": {
          toast.success("Config written");
          router.refresh();
          break;
        }
      }
    },
  });

  const { mutate: setAsDefault } = api.site.setAsDefault.useMutation({
    onSuccess: () => {
      toast.success(`${data.site.name} is now the default site`);
      router.refresh();
    },
  });

  const { isPending: isTesting, mutate: testSshConnection } = api.site.testSshConnection.useMutation({
    onError: (error) => {
      toast.error(error.message);
    },
    onSuccess: (result) => {
      if (result.success) {
        toast.success(result.message);
      } else {
        toast.error(result.message);
      }
    },
  });

  return (
    <>
      <PageHeader
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            <span className="font-mono text-label">{data.site.endpointAddress}</span>
            {data.site.isDefault && <Badge variant="accent">Default</Badge>}
            {data.site.configChanged ? (
              <Badge variant="warning">Pending changes</Badge>
            ) : (
              <Badge variant="success">Up to date</Badge>
            )}
          </span>
        }
        parent="Sites"
        parentHref="/sites"
        title={data.site.name}
      >
        {data.site.hostname && (
          <Button
            className="hidden md:block"
            disabled={isTesting}
            onClick={() => {
              testSshConnection({ id: data.site.id });
            }}
            variant="ghost"
          >
            {isTesting ? "Testing…" : "Test SSH"}
          </Button>
        )}
        <Button
          className="hidden md:block"
          onClick={() => {
            void navigator.clipboard.writeText(data.config);
            toast.success("Copied to clipboard");
          }}
          variant="ghost"
        >
          Copy to clipboard
        </Button>
        <Button
          onClick={async () => {
            await NiceModal.show(AddEditSiteModal, { site: mapSiteForEdit(data.site) });
            refresh();
          }}
          variant="ghost"
        >
          Edit
        </Button>
        <NextLink className={buttonVariants({ variant: "ghost" })} href={`/sites/${data.site.id}/versions`}>
          Versions
        </NextLink>
        {!data.site.isDefault && (
          <Button
            className="hidden md:block"
            onClick={() => {
              setAsDefault({ id: data.site.id });
            }}
            variant="ghost"
          >
            Mark as default
          </Button>
        )}
        <Button
          disabled={isPosting || !data.site.configChanged}
          onClick={() => {
            writeConfig({ id: data.site.id });
          }}
          variant="default"
        >
          Write config
        </Button>
      </PageHeader>
      <div className="flex flex-col gap-4">
        {!!writeCheck?.errorMessage && (
          <InfoCard items={[{ label: "Remote read failed", value: writeCheck.errorMessage }]} tone="danger" />
        )}
        <ConfigDiff
          leftLabel="Current"
          newValue={writeCheck?.config ?? data.config}
          oldValue={writeCheck?.currentConfig ?? ""}
          rightLabel="Generated"
        />
      </div>
    </>
  );
};
