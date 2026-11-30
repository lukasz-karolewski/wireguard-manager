import "server-only";
import fs from "node:fs";
import { z } from "zod";

import type { Prisma } from "~/generated/prisma/client";
import { createTRPCRouter, protectedProcedure, type TrpcContext } from "~/server/api/trpc";
import { compute_hash, generateCIDR, generateWgServerConfig } from "~/server/utils/common";
import { runCommand, shellQuote, wgGenkey, wgPubkey } from "~/server/utils/execShellCommand";
import { ActionType } from "~/server/utils/types";
import { configPathSchema, sshHostnameSchema, wgKeySchema } from "~/server/utils/validators";
import { emptyToNull } from "~/utils";

export const siteRouter = createTRPCRouter({
  create: protectedProcedure
    .input(
      z.object({
        config_path: configPathSchema.optional(),
        dns: emptyToNull(z.union([z.ipv4().optional(), z.ipv6().optional()])),
        dns_pihole: emptyToNull(z.union([z.ipv4().optional(), z.ipv6().optional()])),
        endpointAddress: z.union([z.ipv4(), z.ipv6()]).or(z.string()),
        hostname: emptyToNull(sshHostnameSchema.optional()),
        id: z.number(),
        listenPort: z.number().min(1024).max(65_535).optional(),
        localAddresses: z.string().optional(),

        markAsDefault: z.boolean().optional(),
        name: z.string(),
        postDown: z.string().optional(),
        postUp: z.string().optional(),

        private_key: emptyToNull(wgKeySchema.optional()),
        public_key: emptyToNull(wgKeySchema.optional()),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      let private_key: null | string = null;
      let public_key = "";

      if (input.private_key) {
        private_key = input.private_key;
        public_key = await wgPubkey(private_key);
      } else if (input.public_key) {
        public_key = input.public_key;
      } else {
        private_key = await wgGenkey();
        public_key = await wgPubkey(private_key);
      }

      return ctx.db.$transaction(async (tx) => {
        const createdSite = await tx.site.create({
          data: {
            configPath: input.config_path,
            DNS: input.dns,
            endpointAddress: input.endpointAddress,
            hostname: input.hostname,
            id: input.id,
            listenPort: input.listenPort,
            localAddresses:
              input.localAddresses
                ?.split(",")
                .map((v) => v.trim())
                .join(", ") ?? "",
            name: input.name,
            piholeDNS: input.dns_pihole,
            postDown: input.postDown,
            postUp: input.postUp,
            privateKey: private_key,
            publicKey: public_key,
          },
        });

        if (input.markAsDefault) {
          tx.user
            .update({
              data: { defaultSiteId: createdSite.id },
              where: { id: ctx.session.user.id },
            })
            .catch((error: unknown) => {
              console.error("Failed to set site as default", error);
            });
        }

        tx.auditLog
          .create({
            data: {
              actionType: ActionType.CREATE,
              changedModel: "site",
              changedModelId: createdSite.id,
              createdById: ctx.session.user.id!,
              data: JSON.stringify({
                site: createdSite,
              }),
            },
          })
          .catch((error: unknown) => {
            console.error("Failed to set site as default", error);
          });

        return createdSite;
      });
    }),

  get: protectedProcedure
    .input(
      z.object({
        id: z.number(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const { config, hash, site } = await getSiteConfig(ctx, input);
      const defaultSiteId = await getDefaultSiteId(ctx);

      const currentConfig = await getConfigFromDisk(site.configPath);
      const configChanged = currentConfig ? hash !== compute_hash(currentConfig) : true;

      return {
        config: config,
        site: { ...site, configChanged, isDefault: site.id === defaultSiteId },
      };
    }),

  getAll: protectedProcedure.query(async ({ ctx }) => {
    const [defaultSiteId, sites, wg_network] = await Promise.all([
      getDefaultSiteId(ctx),
      ctx.db.site.findMany({ include: { clients: true }, orderBy: { name: "asc" } }),
      ctx.db.settings.findFirst({
        where: { name: "wg_network" },
      }),
    ]);

    const settings = wg_network ? [wg_network] : [];

    const sitesWithDefault = sites.map((site) => {
      const { clients, ...siteData } = site;
      const remoteHash = site.remoteConfigHash ?? undefined;
      const remoteCheckedAt = site.remoteConfigCheckedAt ?? undefined;

      let needsUpdate: boolean | undefined;
      if (site.hostname && remoteHash) {
        // Use cached remote hash; remote status refresh happens asynchronously client-side
        const otherSites = sites.filter((otherSite) => otherSite.id !== site.id);
        const generatedConfig = generateWgServerConfig(settings, site, otherSites, clients);
        const generatedHash = compute_hash(generatedConfig);
        needsUpdate = generatedHash !== remoteHash;
      }

      return {
        ...siteData,
        assignedNetwork: generateCIDR(wg_network?.value ?? "", site.id, 0, "24"),
        isDefault: site.id === defaultSiteId,
        needsUpdate,
        remoteConfigCheckedAt: remoteCheckedAt,
        remoteConfigHash: remoteHash,
        remoteRefreshError: undefined,
      };
    });

    return sitesWithDefault;
  }),

  getDefault: protectedProcedure.query(async ({ ctx }) => {
    const defaultSiteId = await getDefaultSiteId(ctx);
    if (!defaultSiteId) return null;

    return ctx.db.site.findFirst({
      select: { id: true, name: true },
      where: { id: defaultSiteId },
    });
  }),

  getVersions: protectedProcedure
    .input(
      z.object({
        id: z.number(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const site = await ctx.db.site.findFirstOrThrow({
        where: { id: input.id },
      });

      const versions = await ctx.db.release.findMany({
        include: { createdBy: true },
        orderBy: { createdAt: "desc" },
        where: { SiteId: input.id },
      });

      return { site, versions };
    }),

  needsWrite: protectedProcedure
    .input(
      z.object({
        id: z.number(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const { config, hash: newHash, site } = await getSiteConfig(ctx, input);
      const { currentConfig, errorMessage, hash: currentHash } = await tryGetCurrentConfig(site);

      return { config, currentConfig, errorMessage, needsWrite: newHash !== currentHash };
    }),

  // Refresh remote config cache for a site (TTL 1h unless force)
  refreshRemoteConfig: protectedProcedure
    .input(z.object({ force: z.boolean().optional(), id: z.number() }))
    .mutation(async ({ ctx, input }) => {
      const site = await ctx.db.site.findFirstOrThrow({ where: { id: input.id } });
      if (!site.hostname) {
        return { reason: "No hostname configured", skipped: true };
      }

      const now = new Date();
      const oneHourMs = 60 * 60 * 1000;
      if (
        !input.force &&
        site.remoteConfigCheckedAt &&
        now.getTime() - site.remoteConfigCheckedAt.getTime() < oneHourMs
      ) {
        return {
          reason: "TTL not expired",
          remoteConfigCheckedAt: site.remoteConfigCheckedAt,
          remoteConfigHash: site.remoteConfigHash ?? undefined,
          skipped: true,
        };
      }

      try {
        const { currentConfig, hash } = await getCurrentConfig({
          configPath: site.configPath,
          hostname: site.hostname,
        });

        const updated = await ctx.db.site.update({
          data: {
            remoteConfig: currentConfig,
            remoteConfigCheckedAt: new Date(),
            remoteConfigHash: hash,
          },
          where: { id: site.id },
        });

        // Also compute current generated config hash for comparison
        const { hash: generatedHash } = await getSiteConfig(ctx, { id: site.id });
        const needsUpdate = generatedHash !== hash;

        return {
          needsUpdate,
          remoteConfigCheckedAt: updated.remoteConfigCheckedAt,
          remoteConfigHash: updated.remoteConfigHash ?? undefined,
          skipped: false,
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : "Unknown error";
        return {
          errorMessage: message,
          skipped: false,
        };
      }
    }),

  remove: protectedProcedure
    .input(
      z.object({
        id: z.number(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return ctx.db.$transaction(async (tx) => {
        tx.auditLog
          .create({
            data: {
              actionType: ActionType.DELETE,
              changedModel: "site",
              changedModelId: input.id,
              createdById: ctx.session.user.id!,
              data: "",
            },
          })
          .catch((error: unknown) => {
            console.error("Failed to create audit log when removing site", error);
          });
        return await tx.site.delete({
          where: { id: input.id },
        });
      });
    }),

  setAsDefault: protectedProcedure
    .input(
      z.object({
        id: z.number(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return await ctx.db.user.update({
        data: { defaultSiteId: input.id },
        where: { id: ctx.session.user.id },
      });
    }),

  testSshConnection: protectedProcedure
    .input(
      z.object({
        id: z.number(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const site = await ctx.db.site.findFirstOrThrow({
        where: { id: input.id },
      });

      if (!site.hostname) {
        throw new Error("No hostname configured for this site");
      }

      try {
        // Test SSH connection with a simple command
        const result = await runCommand("ssh", [
          "-o",
          "ConnectTimeout=10",
          "-o",
          "BatchMode=yes",
          "--",
          site.hostname,
          "echo 'SSH connection successful'",
        ]);
        return { message: result.trim(), success: true };
      } catch (error) {
        const errorMessage = error instanceof Error ? error.message : "Unknown error occurred";
        return { message: `SSH connection failed: ${errorMessage}`, success: false };
      }
    }),
  update: protectedProcedure
    .input(
      z.object({
        config_path: configPathSchema.optional(),

        dns: emptyToNull(z.union([z.ipv4().optional(), z.ipv6().optional()])),
        dns_pihole: emptyToNull(z.union([z.ipv4().optional(), z.ipv6().optional()])),
        endpointAddress: z.union([z.ipv4(), z.ipv6()]).or(z.string()).optional(),
        hostname: emptyToNull(sshHostnameSchema.optional()),
        id: z.number(),
        listenPort: z.number().min(1024).max(65_535).optional(),
        localAddresses: z.string().optional(),

        name: z.string().optional(),
        postDown: z.string().optional(),
        postUp: z.string().optional(),
        private_key: emptyToNull(wgKeySchema.optional()),

        public_key: emptyToNull(wgKeySchema.optional()),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { id, private_key, public_key } = input;

      const data: Prisma.SiteUpdateInput = {
        configPath: input.config_path,
        DNS: input.dns,
        endpointAddress: input.endpointAddress,
        hostname: input.hostname,
        listenPort: input.listenPort,
        localAddresses:
          input.localAddresses
            ?.split(",")
            .map((v) => v.trim())
            .join(", ") ?? "",
        name: input.name,
        piholeDNS: input.dns_pihole,
        postDown: input.postDown,
        postUp: input.postUp,
      };

      if (private_key) {
        data.privateKey = private_key;
        data.publicKey = await wgPubkey(private_key);
      } else if (public_key) {
        data.privateKey = "";
        data.publicKey = public_key;
      } else if (private_key === null && public_key === null) {
        // Both key fields explicitly cleared (form sends "", normalized to null): rotate.
        // Omitting them (undefined) keeps the existing keypair.
        data.privateKey = await wgGenkey();
        data.publicKey = await wgPubkey(data.privateKey);
      }

      return ctx.db.$transaction(async (tx) => {
        const updatedSite = await tx.site.update({
          data,
          where: { id },
        });

        tx.auditLog
          .create({
            data: {
              actionType: ActionType.UPDATE,
              changedModel: "site",
              changedModelId: updatedSite.id,
              createdById: ctx.session.user.id!,
              data: JSON.stringify({
                site: updatedSite,
              }),
            },
          })
          .catch((error: unknown) => {
            console.error("Failed to create audit log when settting site as default", error);
          });
        return updatedSite;
      });
    }),
  writeSiteConfigToDisk: protectedProcedure
    .input(
      z.object({
        id: z.number(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { config, hash: newHash, site } = await getSiteConfig(ctx, input);

      await (site.hostname
        ? writeRemoteConfig(site.hostname, site.configPath, config)
        : writeLocalConfig(site.configPath, config));

      // Only create release record after successful file write
      await ctx.db.release.create({
        data: {
          createdById: ctx.session.user.id!,
          data: config,
          hash: newHash,
          pathWritten: [site.hostname ?? "disk", site.configPath].join(":"),
          SiteId: site.id,
        },
      });

      return "written";
    }),
});

async function getConfigFromDisk(configPath: string) {
  return fs.existsSync(configPath) ? await fs.promises.readFile(configPath, "utf8") : "";
}

/**
 * Reads the current configuration from either a remote host via SSH or from local disk.
 *
 * @param site - The site object containing hostname and configPath
 * @returns The current configuration as a string, or null if not found or on error
 */
async function getCurrentConfig(site: { configPath: string; hostname: null | string }) {
  const raw = await (site.hostname
    ? runCommand("ssh", [
        "-o",
        "ConnectTimeout=10",
        "-o",
        "BatchMode=yes",
        "--",
        site.hostname,
        `sudo -n cat ${shellQuote(site.configPath)}`,
      ])
    : getConfigFromDisk(site.configPath));
  const currentConfig = raw.trim();
  const hash = compute_hash(currentConfig);
  return { currentConfig, hash };
}

async function getDefaultSiteId(ctx: TrpcContext) {
  const user = await ctx.db.user.findFirst({
    select: { defaultSiteId: true },
    where: { id: ctx.session?.user?.id },
  });

  return user?.defaultSiteId;
}

/**
 * Retrieves the configuration for a specific site, including settings, other sites, and clients.
 *
 * @param ctx - The TRPC context containing the database connection.
 * @param input - An object containing the site ID.
 * @returns An object containing the generated WireGuard server configuration, its hash, and the site details.
 *
 * @throws Will throw an error if the site with the specified ID is not found.
 */
async function getSiteConfig(ctx: TrpcContext, input: { id: number }) {
  const settings = await ctx.db.settings.findMany();

  const site = await ctx.db.site.findFirstOrThrow({
    include: {
      clients: true,
    },
    where: { id: input.id },
  });

  const otherSites = await ctx.db.site.findMany({
    where: {
      id: {
        not: input.id,
      },
    },
  });

  const config = generateWgServerConfig(settings, site, otherSites, site.clients);
  const hash = compute_hash(config);

  return { config, hash, site };
}

/** Returns current config and captures any error message instead of throwing. */
async function tryGetCurrentConfig(site: { configPath: string; hostname: null | string }) {
  try {
    const { currentConfig, hash } = await getCurrentConfig(site);
    return { currentConfig, errorMessage: undefined as string | undefined, hash };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    // On error, surface the message and return empty config/hash
    const currentConfig = "";
    const hash = compute_hash(currentConfig);
    return { currentConfig, errorMessage: message, hash };
  }
}

async function writeLocalConfig(configPath: string, config: string) {
  if (fs.existsSync(configPath)) {
    await fs.promises.copyFile(configPath, `${configPath}.bak`);
  }

  // write new config to disk with correct permissions
  await fs.promises.writeFile(configPath, config, { encoding: "utf8", mode: 0o600 });
}

/**
 * Remote staging file. Must stay in sync with the sudoers rule documented in README.md
 * ("sudo cp /tmp/wg-remote-config.conf /etc/wireguard/*.conf").
 */
const REMOTE_STAGING_FILE = "/tmp/wg-remote-config.conf";

async function writeRemoteConfig(hostname: string, configPath: string, config: string) {
  // One ssh connection; the config is streamed over stdin. All dynamic values are passed as argv
  // (no local shell) and shell-quoted for the remote shell. Only sudo commands permitted by the
  // README's sudoers rule are used; `sudo -n` fails instead of prompting.
  const target = shellQuote(configPath);
  const staging = shellQuote(REMOTE_STAGING_FILE);
  const remoteScript = [
    "set -e",
    "umask 077",
    // Fails (rather than following it) if another user planted a file/symlink at the staging path:
    // rm can't remove it in sticky /tmp, and noclobber makes the redirect use O_EXCL.
    `rm -f ${staging}`,
    `trap "rm -f ${staging}" EXIT`,
    "set -C",
    `cat > ${staging}`,
    `sudo -n cp ${target} ${shellQuote(`${configPath}.bak`)} 2>/dev/null || true`,
    `sudo -n cp ${staging} ${target}`,
    `sudo -n chmod 600 ${target}`,
  ].join("; ");

  await runCommand("ssh", ["-o", "ConnectTimeout=10", "-o", "BatchMode=yes", "--", hostname, remoteScript], {
    input: config,
  });
}
