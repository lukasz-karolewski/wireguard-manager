import { z } from "zod";

/** A WireGuard key: 32 bytes, base64-encoded (43 chars + "=" padding). */
export const wgKeySchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw480]=$/, "Must be a valid WireGuard key (base64, 44 characters)");

/**
 * A Linux network interface name (max 15 chars). The agent uses it for `/etc/wireguard/<name>.conf`
 * and `wg-quick@<name>`, so it must not start with "-" or contain path separators.
 */
export const interfaceNameSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9_][A-Za-z0-9_.=+-]{0,14}$/, "Must be an interface name like wg0 (max 15 characters)");
