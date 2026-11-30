import { z } from "zod";

/** A WireGuard key: 32 bytes, base64-encoded (43 chars + "=" padding). */
export const wgKeySchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9+/]{42}[AEIMQUYcgkosw480]=$/, "Must be a valid WireGuard key (base64, 44 characters)");

/**
 * An ssh destination: `[user@]host`. Host may be a DNS name, ssh config alias, IPv4 or IPv6 address.
 * Must not start with "-" so it can never be parsed as an ssh/scp option.
 */
export const sshHostnameSchema = z
  .string()
  .trim()
  .max(253)
  .regex(
    /^(?:[A-Za-z0-9_][A-Za-z0-9._-]*@)?[A-Za-z0-9_:][A-Za-z0-9._:-]*$/,
    "Must be an ssh destination like host or user@host",
  );

/** An absolute path to a WireGuard config file, restricted to plain path characters. */
export const configPathSchema = z
  .string()
  .trim()
  .regex(/^\/[A-Za-z0-9._/-]+$/, "Must be an absolute path (letters, digits, '.', '_', '-', '/')");
