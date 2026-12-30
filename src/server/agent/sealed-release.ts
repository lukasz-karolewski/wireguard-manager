import crypto from "node:crypto";

import type { ReleaseResponse, SealedReleaseResponse } from "./protocol";

/**
 * Encrypts a release for the agent that asked for it, inside the tunnel (docs/adr/0004-sealed-releases.md). The tunnel's
 * own key exchange can be broken by a quantum computer, and a release holds the preshared keys that protect against that.
 */

/** DER header that turns a raw ML-KEM-1024 encapsulation key (FIPS 203) into the SPKI form Node imports. */
const SPKI_HEADER = Buffer.from("30820632300b06096086480165030404030382062100", "hex");
const HKDF_INFO = "wireguard-manager sealed release v1";

/** The agent's one-time public key. Throws when it is not a valid ML-KEM-1024 encapsulation key. */
export function importEncapsulationKey(encapsulationKey: string): crypto.KeyObject {
  const raw = Buffer.from(encapsulationKey, "base64");
  return crypto.createPublicKey({ format: "der", key: Buffer.concat([SPKI_HEADER, raw]), type: "spki" });
}

export function sealRelease(release: ReleaseResponse, encapsulationKey: crypto.KeyObject): SealedReleaseResponse {
  const { ciphertext, sharedKey } = crypto.encapsulate(encapsulationKey);
  const key = Buffer.from(crypto.hkdfSync("sha256", sharedKey, "", HKDF_INFO, 32));
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(String(release.releaseId)));
  const sealed = Buffer.concat([cipher.update(JSON.stringify(release), "utf8"), cipher.final(), cipher.getAuthTag()]);
  return {
    kemCiphertext: ciphertext.toString("base64"),
    nonce: nonce.toString("base64"),
    sealed: sealed.toString("base64"),
  };
}
