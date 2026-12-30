import { z } from "zod";
import "server-only";

import type { Prisma } from "~/generated/prisma/client";
import { createTRPCRouter, protectedProcedure } from "~/server/api/trpc";
import { loadClientConnections } from "~/server/client-connections";
import { requirePresharedKeyAgents } from "~/server/preshared-keys";
import { generateClientConfig, generatePresharedKey } from "~/server/utils/common";
import { wgGenkey, wgPubkey } from "~/server/utils/execShellCommand";
import { ActionType, ClientConfigType } from "~/server/utils/types";
import { wgKeySchema } from "~/server/utils/validators";
import { emptyToNull } from "~/utils";

interface Config {
  type: ClientConfigType;
  value: string;
}

export const clientRouter = createTRPCRouter({
  addToSite: protectedProcedure
    .input(
      z.object({
        clientId: z.number(),
        siteId: z.number(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return ctx.db.$transaction(async (tx) => {
        const updatedClient = await tx.client.update({
          data: {
            sites: {
              connect: { id: input.siteId },
            },
          },
          where: { id: input.clientId },
        });

        void tx.auditLog.create({
          data: {
            actionType: ActionType.UPDATE,
            changedModel: "client",
            changedModelId: updatedClient.id,
            createdById: ctx.session.user.id!,
            data: JSON.stringify({
              site: updatedClient,
            }),
          },
        });

        return updatedClient;
      });
    }),

  create: protectedProcedure
    .input(
      z.object({
        email: emptyToNull(z.email().optional()),
        name: z.string(),
        ownerId: emptyToNull(z.string().optional()),
        private_key: emptyToNull(wgKeySchema.optional()),
        siteIds: z.array(z.number()).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const private_key = input.private_key ?? (await wgGenkey());
      const public_key = await wgPubkey(private_key);

      return ctx.db.$transaction(async (tx) => {
        let siteIds = input.siteIds;
        if (!siteIds) {
          const sites = await ctx.db.site.findMany({ select: { id: true } });
          siteIds = sites.map((site) => site.id);
        }

        const newClient = await tx.client.create({
          data: {
            createdById: ctx.session.user.id!,
            email: input.email,
            name: input.name,
            ownerId: input.ownerId ?? ctx.session.user.id!,
            // A supplied private key means a device that is already set up, without a preshared key.
            presharedKey: input.private_key ? null : generatePresharedKey(),
            privateKey: private_key,
            publicKey: public_key,
            sites: {
              connect: siteIds.map((id) => ({ id })),
            },
          },
        });

        void tx.auditLog.create({
          data: {
            actionType: ActionType.CREATE,
            changedModel: "client",
            changedModelId: newClient.id,
            createdById: ctx.session.user.id!,
            data: JSON.stringify({
              site: newClient,
            }),
          },
        });
        return newClient;
      });
    }),

  disable: protectedProcedure
    .input(
      z.object({
        id: z.number(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return await ctx.db.client.update({
        data: { enabled: false },
        where: { id: input.id },
      });
    }),

  enable: protectedProcedure
    .input(
      z.object({
        id: z.number(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return await ctx.db.client.update({
        data: { enabled: true },
        where: { id: input.id },
      });
    }),
  get: protectedProcedure
    .input(
      z.object({
        id: z.number(),
      }),
    )
    .query(async ({ ctx, input }) => {
      // get the client
      const client = await ctx.db.client.findFirstOrThrow({
        include: {
          createdBy: { select: { email: true, name: true } },
          owner: { select: { email: true, name: true } },
          sites: { omit: { privateKey: true } },
        },
        where: { id: input.id },
      });
      if (!client.enabled) return { client, configs: [] };

      // get the sites for the client and mark the default site
      const user = await ctx.db.user.findFirst({
        select: { defaultSiteId: true },
        where: { id: ctx.session.user.id },
      });
      const sites = client.sites;
      const sitesWithDefault = sites.map((site) => {
        return {
          ...site,
          isDefault: site.id === user?.defaultSiteId,
        };
      });

      // get the settings
      const settings = await ctx.db.settings.findMany();

      // Generate configs for each site
      const configs: { configs: Config[]; site: (typeof sitesWithDefault)[number] }[] = [];

      for (const site of sitesWithDefault) {
        // Without the site's key (its agent isn't enrolled yet) a config could never connect.
        if (!site.publicKey) continue;
        const siteConfigs: Config[] = [];
        for (const entry of Object.entries(ClientConfigType)) {
          const [_description, type] = entry;
          // Generate site configs only if PiholeDNS is not empty
          if (
            ((type === ClientConfigType.localOnlyDNS || type === ClientConfigType.allTrafficDNS) && !site.DNS) ||
            ((type === ClientConfigType.localOnlyPiholeDNS || type === ClientConfigType.allTrafficPiholeDNS) &&
              !site.piholeDNS)
          ) {
            continue;
          }

          siteConfigs.push({
            type: type,
            value: generateClientConfig(settings, site, client, type as ClientConfigType),
          });
        }
        configs.push({ configs: siteConfigs, site });
      }

      return {
        client,
        configs,
      };
    }),

  getAll: protectedProcedure
    .input(
      z.object({
        search: z.string().optional(),
        showOnlyMine: z.boolean().optional().prefault(true),
      }),
    )
    .query(async ({ ctx, input }) => {
      const whereConditions: Prisma.ClientWhereInput = {};

      if (input.search) {
        whereConditions.name = { contains: input.search };
      }

      if (input.showOnlyMine) {
        whereConditions.ownerId = ctx.session.user.id;
      }

      return await ctx.db.client.findMany({
        include: {
          createdBy: {
            select: {
              email: true,
              id: true,
              name: true,
            },
          },
          owner: {
            select: {
              email: true,
              id: true,
              name: true,
            },
          },
        },
        orderBy: { name: "asc" },
        where: whereConditions,
      });
    }),

  /** Per site: whether the client is deployed there and how it is connected. Polled, so it carries no configs. */
  getConnections: protectedProcedure
    .input(z.object({ id: z.number() }))
    .query(({ ctx, input }) => loadClientConnections(ctx.db, input.id)),
  remove: protectedProcedure
    .input(
      z.object({
        id: z.number(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return ctx.db.$transaction(async (tx) => {
        void tx.auditLog.create({
          data: {
            actionType: ActionType.DELETE,
            changedModel: "client",
            changedModelId: input.id,
            createdById: ctx.session.user.id!,
            data: "",
          },
        });

        return await tx.client.delete({
          where: { id: input.id },
        });
      });
    }),

  removeFromSite: protectedProcedure
    .input(
      z.object({
        clientId: z.number(),
        siteId: z.number(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return ctx.db.$transaction(async (tx) => {
        const updatedClient = await tx.client.update({
          data: {
            sites: {
              disconnect: { id: input.siteId },
            },
          },
          where: { id: input.clientId },
        });

        void tx.auditLog.create({
          data: {
            actionType: ActionType.UPDATE,
            changedModel: "client",
            changedModelId: updatedClient.id,
            createdById: ctx.session.user.id!,
            data: JSON.stringify({
              site: updatedClient,
            }),
          },
        });

        return updatedClient;
      });
    }),

  /**
   * Adds, replaces or removes a client's preshared key. The client can't connect to a site again until that site is
   * deployed and the device has the new config.
   */
  setPresharedKey: protectedProcedure
    .input(z.object({ action: z.enum(["generate", "remove"]), id: z.number().int() }))
    .mutation(async ({ ctx, input }) => {
      const { action, id } = input;
      const client = await ctx.db.client.findUniqueOrThrow({
        select: { sites: { select: { agent: { select: { version: true } }, name: true } } },
        where: { id },
      });
      // Older agents leave a removed key in place, which would lock the client out.
      if (action === "remove") requirePresharedKeyAgents(client.sites);

      await ctx.db.$transaction(async (tx) => {
        await tx.client.update({
          data: { presharedKey: action === "generate" ? generatePresharedKey() : null },
          where: { id },
        });
        await tx.auditLog.create({
          data: {
            actionType: ActionType.UPDATE,
            changedModel: "client",
            changedModelId: id,
            createdById: ctx.session.user.id!,
            data: JSON.stringify({ presharedKey: action === "generate" ? "generated" : "removed" }),
          },
        });
      });
    }),

  update: protectedProcedure
    .input(
      z.object({
        email: emptyToNull(z.email().optional()),
        id: z.number(),
        name: z.string().min(2).optional(),
        ownerId: emptyToNull(z.string().optional()),
        private_key: emptyToNull(wgKeySchema.optional()),
        siteIds: z.array(z.number()).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { id, private_key } = input;

      const data: Prisma.ClientUpdateInput = {
        email: input.email,
        name: input.name,
        owner: input.ownerId ? { connect: { id: input.ownerId } } : undefined,
        sites: {
          set: input.siteIds?.map((id) => ({ id })),
        },
      };

      if (private_key) {
        data.privateKey = private_key;
        data.publicKey = await wgPubkey(private_key);
      }

      return ctx.db.$transaction(async (tx) => {
        const updatedClient = await tx.client.update({
          data,
          where: { id },
        });

        void tx.auditLog.create({
          data: {
            actionType: ActionType.UPDATE,
            changedModel: "client",
            changedModelId: updatedClient.id,
            createdById: ctx.session.user.id!,
            data: JSON.stringify({
              site: updatedClient,
            }),
          },
        });

        return updatedClient;
      });
    }),
});
