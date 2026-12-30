import "server-only";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import type { Prisma } from "~/generated/prisma/client";
import { bringsPresharedKeys } from "~/lib/config-changes";
import { needsDeploy, type ReleaseStatus } from "~/lib/release-status";
import { announceRelease } from "~/server/agent/events";
import { createTRPCRouter, protectedProcedure, type TrpcContext } from "~/server/api/trpc";
import { presharedKeyPair, requirePresharedKeyAgents } from "~/server/preshared-keys";
import { expectedPeers, findHubId, loadAllSiteConfigs, loadSiteConfig } from "~/server/site-config";
import { recordSiteAudit } from "~/server/utils/audit";
import { generateCIDR, generatePresharedKey } from "~/server/utils/common";
import { ActionType } from "~/server/utils/types";
import { interfaceNameSchema, wgKeySchema } from "~/server/utils/validators";
import { emptyToNull } from "~/utils";

const siteFields = {
  dns: emptyToNull(z.union([z.ipv4().optional(), z.ipv6().optional()])),
  dns_pihole: emptyToNull(z.union([z.ipv4().optional(), z.ipv6().optional()])),
  id: z.number(),
  interface_name: interfaceNameSchema.optional(),
  listenPort: z.number().min(1024).max(65_535).optional(),
  localAddresses: z.string().optional(),
  postDown: z.string().optional(),
  postUp: z.string().optional(),
  /**
   * Site keys live on the site (ADR 0001): the master never generates or stores a site's private key. The public
   * key normally arrives through agent enrollment; it can be entered for a site without an agent. Empty = unknown.
   */
  public_key: emptyToNull(wgKeySchema.optional()),
};

const normalizeLocalAddresses = (localAddresses: string | undefined) =>
  localAddresses
    ?.split(",")
    .map((v) => v.trim())
    .join(", ") ?? "";

export const siteRouter = createTRPCRouter({
  create: protectedProcedure
    .input(
      z.object({
        ...siteFields,
        endpointAddress: z.union([z.ipv4(), z.ipv6()]).or(z.string()),
        markAsDefault: z.boolean().optional(),
        name: z.string(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      return ctx.db.$transaction(async (tx) => {
        const createdSite = await tx.site.create({
          data: {
            DNS: input.dns,
            endpointAddress: input.endpointAddress,
            id: input.id,
            interfaceName: input.interface_name,
            listenPort: input.listenPort,
            localAddresses: normalizeLocalAddresses(input.localAddresses),
            name: input.name,
            piholeDNS: input.dns_pihole,
            postDown: input.postDown,
            postUp: input.postUp,
            publicKey: input.public_key ?? null,
          },
        });

        if (input.markAsDefault) {
          await tx.user.update({
            data: { defaultSiteId: createdSite.id },
            where: { id: ctx.session.user.id },
          });
        }

        await recordSiteAudit(tx, {
          actionType: ActionType.CREATE,
          data: { site: createdSite },
          siteId: createdSite.id,
          userId: ctx.session.user.id!,
        });

        return createdSite;
      });
    }),

  /** Creates a pending Release holding the rendered config; the site's agent picks it up as its desired state. */
  deploy: protectedProcedure.input(z.object({ id: z.number() })).mutation(async ({ ctx, input }) => {
    const { config, hash, site } = await loadSiteConfig(ctx.db, input.id);
    // A revoked agent can't fetch the release, so its version doesn't matter.
    if (!site.agent?.revokedAt && bringsPresharedKeys(site.agent?.appliedRelease?.data ?? "", config)) {
      requirePresharedKeyAgents([site]);
    }

    const release = await ctx.db.$transaction(async (tx) => {
      const created = await tx.release.create({
        data: {
          createdById: ctx.session.user.id!,
          data: config,
          hash,
          SiteId: site.id,
          status: "pending" satisfies ReleaseStatus,
        },
      });
      await recordSiteAudit(tx, {
        actionType: ActionType.DEPLOY,
        data: { hash, releaseId: created.id },
        siteId: site.id,
        userId: ctx.session.user.id!,
      });
      return created;
    });

    // Only after commit: the site's agent picks the new desired release up over its open SSE stream.
    announceRelease(site.id, { hash, releaseId: release.id });

    return release;
  }),

  get: protectedProcedure
    .input(
      z.object({
        id: z.number(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const [{ config, hash, otherSites, presharedKeys, site, wgNetwork }, defaultSiteId, latestRelease, baseRelease] =
        await Promise.all([
          loadSiteConfig(ctx.db, input.id),
          getDefaultSiteId(ctx),
          ctx.db.release.findFirst({
            orderBy: { id: "desc" },
            select: { hash: true, status: true },
            where: { SiteId: input.id },
          }),
          // What the site runs, or is about to: a failed or rolled back release never took effect.
          ctx.db.release.findFirst({
            orderBy: { id: "desc" },
            select: { data: true },
            where: {
              SiteId: input.id,
              status: { notIn: ["failed", "rolled_back"] satisfies ReleaseStatus[] },
            },
          }),
        ]);

      const deployedConfig = baseRelease?.data ?? "";
      // Clients carry private keys, which this page has no use for: only their peer summary is returned.
      const { agent: _agent, clients: _clients, privateKey: _privateKey, ...siteFields } = site;

      return {
        config,
        deployedConfig,
        peers: expectedPeers(wgNetwork, site, otherSites, deployedConfig),
        presharedKeys: otherSites
          .filter((other) => other.publicKey && site.publicKey)
          .map((other) => ({ id: other.id, name: other.name, ...presharedKeys.rollout(site, other) })),
        site: {
          ...siteFields,
          assignedNetwork: generateCIDR(wgNetwork, site.id, 0, "24"),
          configChanged: hash !== latestRelease?.hash,
          isDefault: site.id === defaultSiteId,
          needsDeploy: needsDeploy(hash, latestRelease),
        },
      };
    }),

  getAll: protectedProcedure.query(async ({ ctx }) => {
    const [defaultSiteId, { sites, wgNetwork }, latestReleases] = await Promise.all([
      getDefaultSiteId(ctx),
      loadAllSiteConfigs(ctx.db),
      // Newest release per site: `distinct` keeps the first row per site in this order.
      ctx.db.release.findMany({
        distinct: ["SiteId"],
        orderBy: { id: "desc" },
        select: { hash: true, SiteId: true, status: true },
      }),
    ]);
    const latestBySite = new Map(latestReleases.map((release) => [release.SiteId, release]));

    return sites
      .toSorted((a, b) => a.name.localeCompare(b.name))
      .map(({ agent: _agent, clients: _clients, rendered, ...site }) => ({
        ...site,
        assignedNetwork: generateCIDR(wgNetwork ?? "", site.id, 0, "24"),
        isDefault: site.id === defaultSiteId,
        // Rendered config differs from the latest deployed release (or nothing deployed yet). Unknown until the
        // network is configured, since the config can't be rendered without it.
        needsUpdate: rendered ? needsDeploy(rendered.hash, latestBySite.get(site.id)) : undefined,
      }));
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
        orderBy: { id: "desc" },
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
        await recordSiteAudit(tx, { actionType: ActionType.DELETE, siteId: input.id, userId: ctx.session.user.id! });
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

  /**
   * Adds, replaces or removes the preshared key of the link between two sites. Nothing changes on the sites until
   * they are deployed: first the one that isn't the hub, then the hub (see PresharedKeys).
   */
  setPresharedKey: protectedProcedure
    .input(z.object({ action: z.enum(["generate", "remove"]), id: z.number().int(), peerId: z.number().int() }))
    .mutation(async ({ ctx, input }) => {
      const { action, id, peerId } = input;
      if (id === peerId) throw new TRPCError({ code: "BAD_REQUEST", message: "A site has no link to itself." });

      const settings = await ctx.db.settings.findMany();
      const sites = await ctx.db.site.findMany({
        select: { agent: { select: { appliedReleaseId: true, version: true } }, id: true, name: true },
        where: { id: { in: [id, peerId] } },
      });
      if (sites.length !== 2) throw new TRPCError({ code: "NOT_FOUND", message: "Site not found." });
      requirePresharedKeyAgents(sites);
      // Until an agent has applied a release, it isn't known which key its site runs.
      const undeployed = sites.filter((site) => site.agent && site.agent.appliedReleaseId === null);
      if (undeployed.length > 0) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: `Deploy ${undeployed.map((site) => site.name).join(" and ")} once before changing this key.`,
        });
      }
      // The hub isn't necessarily one of these two sites, but it has to be known to tell whether it is.
      const allSites = await ctx.db.site.findMany({ select: { id: true } });
      if (findHubId(settings, allSites) === null) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message:
            "Set the Agent endpoint in Settings to the hub's tunnel address first. It tells which site has to get a new key last.",
        });
      }

      const pair = presharedKeyPair(id, peerId);
      await ctx.db.$transaction(async (tx) => {
        if (action === "generate") {
          const presharedKey = generatePresharedKey();
          await tx.sitePresharedKey.upsert({
            create: { ...pair, presharedKey },
            update: { presharedKey },
            where: { siteAId_siteBId: pair },
          });
        } else {
          await tx.sitePresharedKey.deleteMany({ where: pair });
        }
        await recordSiteAudit(tx, {
          actionType: ActionType.UPDATE,
          data: { peerSiteId: peerId, presharedKey: action === "generate" ? "generated" : "removed" },
          siteId: id,
          userId: ctx.session.user.id!,
        });
      });
    }),

  update: protectedProcedure
    .input(
      z.object({
        ...siteFields,
        endpointAddress: z.union([z.ipv4(), z.ipv6()]).or(z.string()).optional(),
        name: z.string().optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      const { id, public_key } = input;

      const data: Prisma.SiteUpdateInput = {
        DNS: input.dns,
        endpointAddress: input.endpointAddress,
        interfaceName: input.interface_name,
        listenPort: input.listenPort,
        localAddresses: normalizeLocalAddresses(input.localAddresses),
        name: input.name,
        piholeDNS: input.dns_pihole,
        postDown: input.postDown,
        postUp: input.postUp,
      };

      return ctx.db.$transaction(async (tx) => {
        // Omitted (undefined) keeps the key; sent (a key, or empty = null) sets it.
        if (public_key !== undefined) {
          const current = await tx.site.findUniqueOrThrow({
            select: { agent: { select: { id: true } }, publicKey: true },
            where: { id },
          });
          if (current.agent && public_key !== current.publicKey) {
            throw new TRPCError({
              code: "CONFLICT",
              message: "This site's key belongs to its agent. Re-key it by enrolling the agent again.",
            });
          }
          data.publicKey = public_key;
        }

        const updatedSite = await tx.site.update({
          data,
          where: { id },
        });

        await recordSiteAudit(tx, {
          actionType: ActionType.UPDATE,
          data: { site: updatedSite },
          siteId: updatedSite.id,
          userId: ctx.session.user.id!,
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
