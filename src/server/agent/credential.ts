import { createHash, randomBytes } from "node:crypto";

/** A fresh agent bearer credential: `wga_` + 32 random bytes as unpadded base64url (43 chars). */
export function generateCredential(): string {
  return `wga_${randomBytes(32).toString("base64url")}`;
}

/** What the master stores and looks agents up by: sha256 of the credential, lowercase hex. */
export function hashCredential(credential: string): string {
  return createHash("sha256").update(credential, "utf8").digest("hex");
}
