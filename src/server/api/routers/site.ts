import "server-only";
import { z } from "zod";

import type { Prisma } from "~/generated/prisma/client";
import { publishRelease } from "~/server/agent/events";
import { createTRPCRouter, protectedProcedure, type TrpcContext } from "~/server/api/trpc";
import { compute_hash, generateCIDR, generateWgServerConfig } from "~/server/utils/common";
import { wgGenkey, wgPubkey } from "~/server/utils/execShellCommand";
import { ActionType } from "~/server/utils/types";
import { interfaceNameSchema, wgKeySchema } from "~/server/utils/validators";
import { emptyToNull } from "~/utils";

export const siteRouter = createTRPCRouter({
  create: protectedProcedure
    .input(
      z.object({
        dns: emptyToNull(z.union([z.ipv4().optional(), z.ipv6().optional()])),
        dns_pihole: emptyToNull(z.union([z.ipv4().optional(), z.ipv6().optional()])),
        endpointAddress: z.union([z.ipv4(), z.ipv6()]).or(z.string()),
        id: z.number(),
        interface_name: interfaceNameSchema.optional(),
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
            DNS: input.dns,
            endpointAddress: input.endpointAddress,
            id: input.id,
            interfaceName: input.interface_name,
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

  /** Creates a pending Release holding the rendered config; the site's agent picks it up as its desired state. */
  deploy: protectedProcedure.input(z.object({ id: z.number() })).mutation(async ({ ctx, input }) => {
    const { config, hash, site } = await getSiteConfig(ctx, input);

    const release = await ctx.db.release.create({
      data: {
        createdById: ctx.session.user.id!,
        data: config,
        hash,
        SiteId: site.id,
        status: "pending",
      },
    });

    await ctx.db.auditLog.create({
      data: {
        actionType: ActionType.DEPLOY,
        changedModel: "site",
        changedModelId: site.id,
        createdById: ctx.session.user.id!,
        data: JSON.stringify({ hash, releaseId: release.id }),
      },
    });

    // The site's agent picks the new desired release up over its open SSE stream.
    publishRelease(site.id, { hash, releaseId: release.id });

    return release;
  }),

  get: protectedProcedure
    .input(
      z.object({
        id: z.number(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const [{ config, hash, site }, defaultSiteId, latestRelease] = await Promise.all([
        getSiteConfig(ctx, input),
        getDefaultSiteId(ctx),
        ctx.db.release.findFirst({
          orderBy: { createdAt: "desc" },
          select: { data: true, hash: true },
          where: { SiteId: input.id },
        }),
      ]);

      return {
        config,
        deployedConfig: latestRelease?.data ?? "",
        site: { ...site, configChanged: hash !== latestRelease?.hash, isDefault: site.id === defaultSiteId },
      };
    }),

  getAll: protectedProcedure.query(async ({ ctx }) => {
    const [defaultSiteId, sites, wg_network] = await Promise.all([
      getDefaultSiteId(ctx),
      ctx.db.site.findMany({
        include: {
          clients: true,
          Release: { orderBy: { createdAt: "desc" }, select: { hash: true }, take: 1 },
        },
        orderBy: { name: "asc" },
      }),
      ctx.db.settings.findFirst({
        where: { name: "wg_network" },
      }),
    ]);

    const settings = wg_network ? [wg_network] : [];

    return sites.map((site) => {
      const { clients, Release: latestReleases, ...siteData } = site;
      // Rendered config differs from the latest deployed release (or nothing deployed yet).
      // Unknown until the network is configured, since the config can't be rendered without it.
      let needsUpdate: boolean | undefined;
      if (wg_network) {
        const otherSites = sites.filter((otherSite) => otherSite.id !== site.id);
        const renderedHash = compute_hash(generateWgServerConfig(settings, site, otherSites, clients));
        needsUpdate = renderedHash !== latestReleases[0]?.hash;
      }

      return {
        ...siteData,
        assignedNetwork: generateCIDR(wg_network?.value ?? "", site.id, 0, "24"),
        isDefault: site.id === defaultSiteId,
        needsUpdate,
      };
    });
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

  update: protectedProcedure
    .input(
      z.object({
        dns: emptyToNull(z.union([z.ipv4().optional(), z.ipv6().optional()])),
        dns_pihole: emptyToNull(z.union([z.ipv4().optional(), z.ipv6().optional()])),
        endpointAddress: z.union([z.ipv4(), z.ipv6()]).or(z.string()).optional(),
        id: z.number(),
        interface_name: interfaceNameSchema.optional(),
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
        DNS: input.dns,
        endpointAddress: input.endpointAddress,
        interfaceName: input.interface_name,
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
});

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
