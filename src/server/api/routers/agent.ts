import "server-only";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { canSelfUpdate } from "~/lib/agent-version";
import { applyResultSchema, releaseStatusSchema } from "~/lib/release-status";
import { generateCredential, hashCredential } from "~/server/agent/credential";
import { announceSettings, announceUpdate, closeSiteStreams } from "~/server/agent/events";
import {
  type BootstrapBundle,
  encodeBootstrapBundle,
  peerStatusSchema,
  rollbackTimeoutSecondsSchema,
} from "~/server/agent/protocol";
import { createTRPCRouter, protectedProcedure, type TrpcContext } from "~/server/api/trpc";
import { findSetting, findWgNetwork, loadSiteConfig } from "~/server/site-config";
import { recordSiteAudit } from "~/server/utils/audit";
import { ActionType } from "~/server/utils/types";
import { wgKeySchema } from "~/server/utils/validators";

const siteInput = z.object({ siteId: z.number().int() });
const RELEASE_LIST_LIMIT = 20;
/**
 * A peer in use renews its handshake at least every 3 minutes; the extra minute covers the agent reporting only
 * once a minute.
 */
const PEER_ACTIVE_MS = 4 * 60 * 1000;

export const agentRouter = createTRPCRouter({
  /**
   * Enrolls the agent on a site from the public key it printed: adopts the site's stored key (or, with
   * `confirmRekey`, replaces it), issues a credential (stored only as a hash), drops the site's private key
   * from the database and returns the one-shot `wg-agent enroll <bundle>` command.
   */
  enroll: protectedProcedure
    .input(siteInput.extend({ confirmRekey: z.boolean().optional(), publicKey: wgKeySchema }))
    .mutation(async ({ ctx, input }) => {
      const agentEndpoint = await getAgentEndpoint(ctx);
      const site = await ctx.db.site.findUniqueOrThrow({ where: { id: input.siteId } });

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

      const agent = await ctx.db.$transaction(async (tx) => {
        await tx.site.update({
          data: { privateKey: null, publicKey: input.publicKey },
          where: { id: site.id },
        });
        const enrolledAt = new Date();
        const enrolled = await tx.agent.upsert({
          create: { credentialHash, enrolledAt, siteId: site.id },
          update: { connected: false, credentialHash, enrolledAt, revokedAt: null },
          where: { siteId: site.id },
        });
        await recordSiteAudit(tx, {
          actionType: ActionType.ENROLL,
          data: { credentialHash, previousPublicKey: site.publicKey, publicKey: input.publicKey },
          siteId: site.id,
          userId: ctx.session.user.id!,
        });
        return enrolled;
      });
      // A re-enroll replaces the credential: drop any stream still authenticated with the old one.
      closeSiteStreams(site.id);

      const { config, otherSites } = await loadSiteConfig(ctx.db, site.id, "bootstrap");

      return {
        command: enrollCommand({
          agentEndpoint,
          config,
          credential,
          interfaceName: site.interfaceName,
          rollbackTimeoutSeconds: agent.rollbackTimeoutSeconds,
        }),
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
      orderBy: { id: "desc" },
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
    return releases.map(({ createdBy, status, ...release }) => ({
      ...release,
      createdBy: createdBy.name,
      status: releaseStatusSchema.parse(status),
    }));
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
        autoUpdate: true,
        connected: true,
        driftDetected: true,
        enrolledAt: true,
        lastApplyAt: true,
        lastApplyError: true,
        lastApplyStatus: true,
        lastSeenAt: true,
        peerStatus: true,
        revokedAt: true,
        rollbackTimeoutSeconds: true,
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

    const online = agent.connected && agent.revokedAt === null;
    const activeSince = Date.now() - PEER_ACTIVE_MS;

    return {
      appliedReleaseId: agent.appliedReleaseId,
      autoUpdate: agent.autoUpdate,
      drift: agent.driftDetected,
      enrolledAt: agent.enrolledAt,
      lastApply: agent.lastApplyStatus
        ? {
            at: agent.lastApplyAt,
            error: agent.lastApplyError,
            status: applyResultSchema.parse(agent.lastApplyStatus),
          }
        : null,
      lastSeenAt: agent.lastSeenAt,
      online,
      peers: reportedPeers.map((peer) => ({
        // Only an online agent's report is recent enough to tell.
        active: online && peer.latestHandshake * 1000 >= activeSince,
        endpoint: peer.endpoint,
        // Unix seconds; 0 means the peer never completed a handshake.
        latestHandshake: peer.latestHandshake ? new Date(peer.latestHandshake * 1000) : null,
        name: nameByKey.get(peer.publicKey) ?? null,
        publicKey: peer.publicKey,
        rxBytes: peer.rxBytes,
        txBytes: peer.txBytes,
      })),
      revokedAt: agent.revokedAt,
      rollbackTimeoutSeconds: agent.rollbackTimeoutSeconds,
      version: agent.version,
    };
  }),

  /**
   * Asks a site's agent to install the newest agent release now instead of at its next scheduled check. Only an
   * online agent can be asked; the outcome shows as the version it reports afterwards.
   */
  requestUpdate: protectedProcedure.input(siteInput).mutation(async ({ ctx, input }) => {
    const agent = await getEnrolledAgent(ctx, input.siteId);
    if (!canSelfUpdate(agent.version)) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "This agent version can't update itself. Run the installer on the site.",
      });
    }
    return ctx.db.$transaction(async (tx) => {
      await recordSiteAudit(tx, {
        actionType: ActionType.UPDATE_AGENT,
        data: { fromVersion: agent.version },
        siteId: input.siteId,
        userId: ctx.session.user.id!,
      });
      // Last, so a request that reached nobody leaves no audit entry.
      if (!announceUpdate(input.siteId)) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "The agent is offline. Try again once it is online.",
        });
      }
      return { requested: true };
    });
  }),

  /** Cuts a site's agent off: its credential stops authenticating until the site is re-enrolled or rotated. */
  revoke: protectedProcedure.input(siteInput).mutation(async ({ ctx, input }) => {
    await getEnrolledAgent(ctx, input.siteId);

    const result = await ctx.db.$transaction(async (tx) => {
      await tx.agent.update({ data: { connected: false, revokedAt: new Date() }, where: { siteId: input.siteId } });
      await recordSiteAudit(tx, { actionType: ActionType.REVOKE, siteId: input.siteId, userId: ctx.session.user.id! });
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
    const agent = await getEnrolledAgent(ctx, input.siteId);
    const agentEndpoint = await getAgentEndpoint(ctx);
    const { config, site } = await loadSiteConfig(ctx.db, input.siteId, "bootstrap");

    const credential = generateCredential();
    const credentialHash = hashCredential(credential);

    await ctx.db.$transaction(async (tx) => {
      await tx.agent.update({ data: { credentialHash, revokedAt: null }, where: { siteId: site.id } });
      await recordSiteAudit(tx, {
        actionType: ActionType.ROTATE_CREDENTIAL,
        data: { credentialHash },
        siteId: site.id,
        userId: ctx.session.user.id!,
      });
    });
    // The old credential must not keep a live stream open.
    closeSiteStreams(site.id);

    return {
      command: enrollCommand({
        agentEndpoint,
        config,
        credential,
        interfaceName: site.interfaceName,
        rollbackTimeoutSeconds: agent.rollbackTimeoutSeconds,
      }),
    };
  }),

  /** Sets whether a site's agent installs new agent releases by itself. Delivered now, or when it next connects. */
  setAutoUpdate: protectedProcedure
    .input(siteInput.extend({ autoUpdate: z.boolean() }))
    .mutation(async ({ ctx, input }) => {
      await getEnrolledAgent(ctx, input.siteId);
      const { autoUpdate } = input;

      await ctx.db.$transaction(async (tx) => {
        await tx.agent.update({ data: { autoUpdate }, where: { siteId: input.siteId } });
        await recordSiteAudit(tx, {
          actionType: ActionType.UPDATE,
          data: { autoUpdate },
          siteId: input.siteId,
          userId: ctx.session.user.id!,
        });
      });
      announceSettings(input.siteId, { autoUpdate });
      return { autoUpdate };
    }),

  /**
   * Sets how long a site's agent waits to re-establish its stream after an apply before rolling back. The agent
   * reads it from its bootstrap bundle, so the new value reaches it with the next enroll or credential rotation.
   */
  setRollbackTimeout: protectedProcedure
    .input(siteInput.extend({ rollbackTimeoutSeconds: rollbackTimeoutSecondsSchema }))
    .mutation(async ({ ctx, input }) => {
      await getEnrolledAgent(ctx, input.siteId);
      const { rollbackTimeoutSeconds } = input;

      return ctx.db.$transaction(async (tx) => {
        await tx.agent.update({ data: { rollbackTimeoutSeconds }, where: { siteId: input.siteId } });
        await recordSiteAudit(tx, {
          actionType: ActionType.UPDATE,
          data: { rollbackTimeoutSeconds },
          siteId: input.siteId,
          userId: ctx.session.user.id!,
        });
        return { rollbackTimeoutSeconds };
      });
    }),
});

function enrollCommand(bundle: Omit<BootstrapBundle, "version">) {
  return `wg-agent enroll ${encodeBootstrapBundle({ ...bundle, version: 1 })}`;
}

async function getEnrolledAgent(ctx: TrpcContext, siteId: number) {
  const agent = await ctx.db.agent.findUnique({ where: { siteId } });
  if (!agent) {
    throw new TRPCError({ code: "NOT_FOUND", message: "This site has no enrolled agent." });
  }
  return agent;
}

/** The Agent endpoint a bootstrap bundle points at; enrollment is blocked until it and the network are configured. */
async function getAgentEndpoint(ctx: TrpcContext): Promise<string> {
  const settings = await ctx.db.settings.findMany();
  const agentEndpoint = findSetting(settings, "agent_endpoint");
  if (!agentEndpoint) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Set the Agent endpoint in Settings before enrolling an agent.",
    });
  }
  if (!findWgNetwork(settings)) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "Set the WireGuard network in Settings before enrolling an agent.",
    });
  }
  return agentEndpoint;
}
