import { describe, expect, test } from "vitest";

import { configPathSchema, sshHostnameSchema, wgKeySchema } from "./validators";

const VALID_KEY = "2MFTeIfiwt1UdMfPpkFPZPayaXnJpEG8EZ2M6GKeaGE=";

describe("wgKeySchema", () => {
  test("accepts a real WireGuard key", () => {
    expect(wgKeySchema.safeParse(VALID_KEY).success).toBe(true);
  });

  test("trims surrounding whitespace", () => {
    expect(wgKeySchema.parse(`  ${VALID_KEY}\n`)).toBe(VALID_KEY);
  });

  test.each([
    ["injection payload padded to 44", `";touch /tmp/x;echo "`.padEnd(44, "a")],
    ["command substitution", "$(touch /tmp/x)".padEnd(44, "a")],
    ["backticks", "`id`".padEnd(44, "a")],
    ["44 a's (no padding, not a key)", "a".repeat(44)],
    ["too short", VALID_KEY.slice(0, 40)],
    ["too long", `${VALID_KEY}A`],
    ["missing trailing =", `${VALID_KEY.slice(0, 43)}A`],
    ["non-canonical last char", `${"A".repeat(42)}B=`],
    ["embedded newline", `${VALID_KEY.slice(0, 20)}\n${VALID_KEY.slice(21)}`],
    ["empty", ""],
  ])("rejects %s", (_name, value) => {
    expect(wgKeySchema.safeParse(value).success).toBe(false);
  });
});

describe("sshHostnameSchema", () => {
  test.each([
    "host",
    "host.example.com",
    "user@host",
    "user@host.example.com",
    "192.168.1.1",
    "fe80::1",
    "my_host",
    "root@10.0.0.1",
  ])("accepts %s", (value) => {
    expect(sshHostnameSchema.safeParse(value).success).toBe(true);
  });

  test.each([
    "-oProxyCommand=id",
    "-o",
    "user@-oProxyCommand=id",
    "host;id",
    "$(id)",
    "`id`",
    "host id",
    "host|id",
    "host&id",
    "host\nid",
    "host'x",
    'host"x',
    "",
    "@host",
    "a@b@c",
    "a".repeat(254),
  ])("rejects %j", (value) => {
    expect(sshHostnameSchema.safeParse(value).success).toBe(false);
  });
});

describe("configPathSchema", () => {
  test.each(["/etc/wireguard/wg0.conf", "/tmp/a_b-c.d/wg.conf", "/wg0.conf"])("accepts %s", (value) => {
    expect(configPathSchema.safeParse(value).success).toBe(true);
  });

  test.each([
    ["relative path", "etc/wg0.conf"],
    ["dot-relative", "./wg0.conf"],
    ["double quote", '/etc/"wg0.conf'],
    ["single quote", "/etc/'wg0.conf"],
    ["semicolon", "/etc/wg0.conf;id"],
    ["space", "/etc/my wg0.conf"],
    ["command substitution", "/etc/$(id).conf"],
    ["backtick", "/etc/`id`.conf"],
    ["newline", "/etc/wg0\n.conf"],
    ["empty", ""],
  ])("rejects %s", (_name, value) => {
    expect(configPathSchema.safeParse(value).success).toBe(false);
  });
});
