/**
 * Wire format of the master <-> site agent protocol.
 *
 * The normative description lives in `docs/agent-protocol.md`; example payloads in `protocol/fixtures/` are
 * validated against these schemas here and by the Go agent's tests, so both sides stay in lock-step.
 */
import { z } from "zod";

import { applyResultSchema } from "~/lib/release-status";
import { interfaceNameSchema } from "~/server/utils/validators";

export { interfaceNameSchema };

export const AGENT_API_PATHS = {
  events: "/api/agent/events",
  release: "/api/agent/releases/:releaseId",
  status: "/api/agent/status",
} as const;

/** sha256 of the exact UTF-8 bytes of the rendered key-less config, as 64 lowercase hex chars. */
export const configHashSchema = z.string().regex(/^[0-9a-f]{64}$/);

const releaseIdSchema = z.number().int().positive();

/** A rendered site config as the master serves it: never contains a `PrivateKey` line. */
export const keylessConfigSchema = z
  .string()
  .min(1)
  .refine((config) => !/^\s*PrivateKey\s*=/im.test(config), { message: "config must not contain a PrivateKey" });

/** `data` of an SSE `event: release` — the site's current desired release. */
export const releaseEventSchema = z.object({
  hash: configHashSchema,
  releaseId: releaseIdSchema,
});
export type ReleaseEvent = z.infer<typeof releaseEventSchema>;

/** `data` of an SSE `event: settings` — what the agent should do on its own; sent on connect and on change. */
export const settingsEventSchema = z.object({ autoUpdate: z.boolean() });
export type SettingsEvent = z.infer<typeof settingsEventSchema>;

/** Body of `GET /api/agent/releases/:releaseId`. */
export const releaseResponseSchema = z.object({
  config: keylessConfigSchema,
  hash: configHashSchema,
  interfaceName: interfaceNameSchema,
  releaseId: releaseIdSchema,
});
export type ReleaseResponse = z.infer<typeof releaseResponseSchema>;

/** Standard padded base64 of exactly `bytes` bytes. */
const base64Schema = (bytes: number) =>
  z
    .base64()
    .length(Math.ceil(bytes / 3) * 4)
    .refine((value) => Buffer.from(value, "base64").length === bytes);

/** Body of `POST /api/agent/releases/:releaseId`: the agent's one-time ML-KEM-1024 encapsulation key. */
export const sealedReleaseRequestSchema = z.object({ encapsulationKey: base64Schema(1568) });
export type SealedReleaseRequest = z.infer<typeof sealedReleaseRequestSchema>;

/** Its response: a `ReleaseResponse` that only the holder of the matching decapsulation key can read. */
export const sealedReleaseResponseSchema = z.object({
  kemCiphertext: base64Schema(1568),
  nonce: base64Schema(12),
  sealed: z.base64().min(1),
});
export type SealedReleaseResponse = z.infer<typeof sealedReleaseResponseSchema>;

export { type ApplyResult, applyResultSchema } from "~/lib/release-status";

export const peerStatusSchema = z.object({
  endpoint: z.string().min(1).nullable(),
  /** Unix seconds of the latest handshake; 0 = never. */
  latestHandshake: z.number().int().nonnegative(),
  publicKey: z.string().min(1),
  rxBytes: z.number().int().nonnegative(),
  txBytes: z.number().int().nonnegative(),
});
export type PeerStatus = z.infer<typeof peerStatusSchema>;

/** Body of `POST /api/agent/status`. */
export const statusRequestSchema = z.object({
  agentVersion: z.string().min(1),
  appliedHash: configHashSchema.nullable(),
  appliedReleaseId: releaseIdSchema.nullable(),
  applyResult: applyResultSchema.nullable(),
  attemptedReleaseId: releaseIdSchema.nullable(),
  drift: z.boolean(),
  error: z.string().optional(),
  peers: z.array(peerStatusSchema),
});
export type StatusRequest = z.infer<typeof statusRequestSchema>;

/** Body of every non-2xx agent API response. */
export const errorResponseSchema = z.object({ error: z.string() });
export type ErrorResponse = z.infer<typeof errorResponseSchema>;

/** Bounds of an agent's rollback timeout (seconds to re-establish the stream after an apply before rolling back). */
export const ROLLBACK_TIMEOUT_SECONDS = { default: 90, max: 3600, min: 15 } as const;
export const rollbackTimeoutSecondsSchema = z
  .number()
  .int()
  .min(ROLLBACK_TIMEOUT_SECONDS.min)
  .max(ROLLBACK_TIMEOUT_SECONDS.max);

/** Decoded payload of the `wg-agent enroll <bundle>` argument. */
export const bootstrapBundleSchema = z.object({
  agentEndpoint: z.url({ protocol: /^https?$/ }),
  config: keylessConfigSchema,
  credential: z.string().regex(/^wga_[A-Za-z0-9_-]{43}$/),
  interfaceName: interfaceNameSchema,
  rollbackTimeoutSeconds: rollbackTimeoutSecondsSchema,
  version: z.literal(1),
});
export type BootstrapBundle = z.infer<typeof bootstrapBundleSchema>;

/** Standard base64 (RFC 4648 §4, padded) of the compact UTF-8 JSON of the bundle. */
export function encodeBootstrapBundle(bundle: BootstrapBundle): string {
  return Buffer.from(JSON.stringify(bootstrapBundleSchema.parse(bundle)), "utf8").toString("base64");
}

export function decodeBootstrapBundle(encoded: string): BootstrapBundle {
  return bootstrapBundleSchema.parse(JSON.parse(Buffer.from(encoded, "base64").toString("utf8")));
}
