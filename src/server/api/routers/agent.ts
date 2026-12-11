import "server-only";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import type { Settings } from "~/generated/prisma/client";
import { generateCredential, hashCredential } from "~/server/agent/credential";
import { closeSiteStreams } from "~/server/agent/events";
import { encodeBootstrapBundle, peerStatusSchema } from "~/server/agent/protocol";
import { createTRPCRouter, protectedProcedure, type TrpcContext } from "~/server/api/trpc";
import { generateWgServerConfig } from "~/server/utils/common";
import { ActionType } from "~/server/utils/types";
import { wgKeySchema } from "~/server/utils/validators";

const siteInput = z.object({ siteId: z.number().int() });
const RELEASE_LIST_LIMIT = 20;

export const agentRouter = createTRPCRouter({
  /**
   * Enrolls the agent on a site from the public key it printed: adopts the site's stored key (or, with
   * `confirmRekey`, replaces it), issues a credential (stored only as a hash), drops the site's private key
   * from the database and returns the one-shot `wg-agent enroll <bundle>` command.
   */
  enroll: protectedProcedure
    .input(siteInput.extend({ confirmRekey: z.boolean().optional(), publicKey: wgKeySchema }))
    .mutation(async ({ ctx, input }) => {
      const settings = await getAgentSettings(ctx);
      const site = await ctx.db.site.findUniqueOrThrow({ include: { clients: true }, where: { id: input.siteId } });

      const rekeyed = Boolean(site.publicKey) && site.publicKey !== input.publicKey;
      if (rekeyed && !input.confirmRekey) {
        throw new TRPCError({
          code: "CONFLICT",
          message:
            "This public key does not match the site's current key. Confirm the re-key to replace it; every other site will need a redeploy.",
        });
      }

      const credential = generateCredential();
      const credentialHash = hashCredential(credential);
      const otherSites = await ctx.db.site.findMany({ orderBy: { name: "asc" }, where: { id: { not: site.id } } });

      const updatedSite = await ctx.db.$transaction(async (tx) => {
        const updated = await tx.site.update({
          data: { privateKey: null, publicKey: input.publicKey },
          where: { id: site.id },
        });
        const enrolledAt = new Date();
        await tx.agent.upsert({
          create: { credentialHash, enrolledAt, siteId: site.id },
          update: { connected: false, credentialHash, enrolledAt, revokedAt: null },
          where: { siteId: site.id },
        });
        await tx.auditLog.create({
          data: {
            actionType: ActionType.ENROLL,
            changedModel: "site",
            changedModelId: site.id,
            createdById: ctx.session.user.id!,
            data: JSON.stringify({ credentialHash, previousPublicKey: site.publicKey, publicKey: input.publicKey }),
          },
        });
        return updated;
      });
      // A re-enroll replaces the credential: drop any stream still authenticated with the old one.
      closeSiteStreams(site.id);

      const config = generateWgServerConfig(settings.all, updatedSite, otherSites, site.clients);

      return {
        command: enrollCommand(settings.agentEndpoint, credential, config, updatedSite.interfaceName),
        rekeyed,
        // Every other site renders this site as a peer, so its deployed config still carries the old key.
        sitesNeedingRedeploy: rekeyed ? otherSites.map(({ id, name }) => ({ id, name })) : [],
      };
    }),

  /** Enrollment state of a site's agent, or null if it has never enrolled. Never exposes the credential hash. */
  getEnrollment: protectedProcedure.input(siteInput).query(async ({ ctx, input }) => {
    const agent = await ctx.db.agent.findUnique({
      select: { enrolledAt: true, revokedAt: true },
      where: { siteId: input.siteId },
    });
    return agent ? { enrolledAt: agent.enrolledAt, revokedAt: agent.revokedAt } : null;
  }),

  /**
   * A site's most recent releases, newest first, with the outcome its agent reported for each (and the error
   * when it failed or rolled back). Leaves out the rendered config.
   */
  getReleases: protectedProcedure.input(siteInput).query(async ({ ctx, input }) => {
    const releases = await ctx.db.release.findMany({
      orderBy: { createdAt: "desc" },
      select: {
        appliedAt: true,
        createdAt: true,
        createdBy: { select: { name: true } },
        error: true,
        hash: true,
        id: true,
        status: true,
      },
      take: RELEASE_LIST_LIMIT,
      where: { SiteId: input.siteId },
    });
    return releases.map(({ createdBy, ...release }) => ({ ...release, createdBy: createdBy.name }));
  }),

  /**
   * What a site's agent last reported: liveness, version, last apply outcome, drift and per-peer handshake/
   * transfer stats (peers named after the site or client owning the key). Null if it never enrolled.
   * Never exposes the credential hash.
   */
  getStatus: protectedProcedure.input(siteInput).query(async ({ ctx, input }) => {
    const agent = await ctx.db.agent.findUnique({
      select: {
        appliedReleaseId: true,
        connected: true,
        driftDetected: true,
        enrolledAt: true,
        lastApplyAt: true,
        lastApplyError: true,
        lastApplyStatus: true,
        lastSeenAt: true,
        peerStatus: true,
        revokedAt: true,
        version: true,
      },
      where: { siteId: input.siteId },
    });
    if (!agent) return null;

    const reported = peerStatusSchema.array().safeParse(agent.peerStatus);
    const reportedPeers = reported.success ? reported.data : [];
    const keys = reportedPeers.map((peer) => peer.publicKey);
    const [sites, clients] = keys.length
      ? await Promise.all([
          ctx.db.site.findMany({ select: { name: true, publicKey: true }, where: { publicKey: { in: keys } } }),
          ctx.db.client.findMany({ select: { name: true, publicKey: true }, where: { publicKey: { in: keys } } }),
        ])
      : [[], []];
    const nameByKey = new Map([...clients, ...sites].map(({ name, publicKey }) => [publicKey, name]));

    return {
      appliedReleaseId: agent.appliedReleaseId,
      drift: agent.driftDetected,
      enrolledAt: agent.enrolledAt,
      lastApply: agent.lastApplyStatus
        ? { at: agent.lastApplyAt, error: agent.lastApplyError, status: agent.lastApplyStatus }
        : null,
      lastSeenAt: agent.lastSeenAt,
      online: agent.connected && agent.revokedAt === null,
      peers: reportedPeers.map((peer) => ({
        endpoint: peer.endpoint,
        // Unix seconds; 0 means the peer never completed a handshake.
        latestHandshake: peer.latestHandshake ? new Date(peer.latestHandshake * 1000) : null,
        name: nameByKey.get(peer.publicKey) ?? null,
        publicKey: peer.publicKey,
        rxBytes: peer.rxBytes,
        txBytes: peer.txBytes,
      })),
      revokedAt: agent.revokedAt,
      version: agent.version,
    };
  }),

  /** Cuts a site's agent off: its credential stops authenticating until the site is re-enrolled or rotated. */
  revoke: protectedProcedure.input(siteInput).mutation(async ({ ctx, input }) => {
    await getEnrolledAgent(ctx, input.siteId);

    const result = await ctx.db.$transaction(async (tx) => {
      await tx.agent.update({ data: { connected: false, revokedAt: new Date() }, where: { siteId: input.siteId } });
      await tx.auditLog.create({
        data: {
          actionType: ActionType.REVOKE,
          changedModel: "site",
          changedModelId: input.siteId,
          createdById: ctx.session.user.id!,
          data: "",
        },
      });
      return { revoked: true };
    });
    // The revoked credential must not keep a live stream open.
    closeSiteStreams(input.siteId);
    return result;
  }),

  /**
   * Replaces a site agent's credential (the old one stops working immediately) and returns a fresh
   * `wg-agent enroll <bundle>` command carrying the new credential.
   */
  rotateCredential: protectedProcedure.input(siteInput).mutation(async ({ ctx, input }) => {
    await getEnrolledAgent(ctx, input.siteId);
    const settings = await getAgentSettings(ctx);
    const site = await ctx.db.site.findUniqueOrThrow({ include: { clients: true }, where: { id: input.siteId } });
    const otherSites = await ctx.db.site.findMany({ where: { id: { not: site.id } } });

    const credential = generateCredential();
    const credentialHash = hashCredential(credential);

    await ctx.db.$transaction(async (tx) => {
      await tx.agent.update({ data: { credentialHash, revokedAt: null }, where: { siteId: site.id } });
      await tx.auditLog.create({
        data: {
          actionType: ActionType.ROTATE_CREDENTIAL,
          changedModel: "site",
          changedModelId: site.id,
          createdById: ctx.session.user.id!,
          data: JSON.stringify({ credentialHash }),
        },
      });
    });
    // The old credential must not keep a live stream open.
    closeSiteStreams(site.id);

    const config = generateWgServerConfig(settings.all, site, otherSites, site.clients);
    return { command: enrollCommand(settings.agentEndpoint, credential, config, site.interfaceName) };
  }),
});

function enrollCommand(agentEndpoint: string, credential: string, config: string, interfaceName: string) {
  return `wg-agent enroll ${encodeBootstrapBundle({ agentEndpoint, config, credential, interfaceName, version: 1 })}`;
}

async function getEnrolledAgent(ctx: TrpcContext, siteId: number) {
  const agent = await ctx.db.agent.findUnique({ where: { siteId } });
  if (!agent) {
    throw new TRPCError({ code: "NOT_FOUND", message: "This site has no enrolled agent." });
  }
  return agent;
}

/** Settings a bootstrap bundle needs; enrollment is blocked until both are configured. */
async function getAgentSettings(ctx: TrpcContext): Promise<{ agentEndpoint: string; all: Settings[] }> {
  const all = await ctx.db.settings.findMany();
  const agentEndpoint = all.find((setting) => setting.name === "agent_endpoint")?.value;
  if (!agentEndpoint) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Set the Agent endpoint in Settings before enrolling an agent.",
    });
  }
  if (!all.some((setting) => setting.name === "wg_network")) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Set the WireGuard network in Settings before enrolling an agent.",
    });
  }
  return { agentEndpoint, all };
}
