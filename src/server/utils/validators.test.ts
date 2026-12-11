import { describe, expect, test } from "vitest";

import { interfaceNameSchema, wgKeySchema } from "./validators";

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

describe("interfaceNameSchema", () => {
  test.each(["wg0", "wg1", "wg_site-2", "a", "abcdefghijklmno"])("accepts %s", (value) => {
    expect(interfaceNameSchema.safeParse(value).success).toBe(true);
  });

  test.each([
    ["leading dash (option injection)", "-wg0"],
    ["path traversal", "../wg0"],
    ["dot", "."],
    ["slash", "wg/0"],
    ["semicolon", "wg0;id"],
    ["space", "wg 0"],
    ["command substitution", "$(id)"],
    ["newline", "wg\n0"],
    ["longer than 15 chars", "abcdefghijklmnop"],
    ["empty", ""],
  ])("rejects %s", (_name, value) => {
    expect(interfaceNameSchema.safeParse(value).success).toBe(false);
  });
});
