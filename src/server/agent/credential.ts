import { createHash, randomBytes } from "node:crypto";

/** Issues a new agent credential: `wga_` + 32 random bytes as unpadded base64url (43 chars). */
export function generateCredential(): string {
  return `wga_${randomBytes(32).toString("base64url")}`;
}

/** The form the master stores and looks credentials up by: sha256, lowercase hex. */
export function hashCredential(credential: string): string {
  return createHash("sha256").update(credential, "utf8").digest("hex");
}
