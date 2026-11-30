import { execFileSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";
import { describe, expect, test } from "vitest";

import { runCommand, ShellCommandError, shellQuote, wgGenkey, wgPubkey } from "./execShellCommand";

function hasWg() {
  try {
    execFileSync("wg", ["--version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

describe("runCommand", () => {
  test("returns trimmed stdout", async () => {
    await expect(runCommand("echo", ["  hello  "])).resolves.toBe("hello");
  });

  test("delivers input on stdin", async () => {
    await expect(runCommand("cat", [], { input: "from stdin\n" })).resolves.toBe("from stdin");
  });

  test("rejects with ShellCommandError carrying the exit code", async () => {
    const error = await runCommand("sh", ["-c", "echo oops >&2; exit 3"]).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ShellCommandError);
    expect(error).toMatchObject({ cmd: "sh", code: 3, stderr: "oops\n" });
  });

  test("rejects when the binary does not exist", async () => {
    const error = await runCommand("definitely-not-a-real-binary-xyz").catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ShellCommandError);
    expect((error as ShellCommandError).code).toBeNull();
  });

  test("does not interpret shell metacharacters in arguments", async () => {
    await expect(runCommand("echo", ["$(id); x"])).resolves.toBe("$(id); x");
  });

  test("does not execute injected commands", async () => {
    const marker = `/tmp/runcommand-injection-${process.pid}`;
    rmSync(marker, { force: true });

    await runCommand("echo", [`;touch ${marker};`, `$(touch ${marker})`]);

    expect(existsSync(marker)).toBe(false);
  });

  test("rejects when output exceeds the size cap", async () => {
    const error = await runCommand("head", ["-c", String(11 * 1024 * 1024), "/dev/zero"]).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(ShellCommandError);
    expect((error as Error).message).toContain("exceeded limit");
  });
});

describe("shellQuote", () => {
  test.each([
    "plain",
    "with space",
    "it's",
    "'''",
    "$(id)",
    "`id`",
    'say "hi"',
    "a;b|c&d",
    "back\\slash",
    "line1\nline2",
    "*?[glob]",
    "",
  ])("round-trips %j through sh", async (value) => {
    // printf %s preserves the value exactly; runCommand trims, so compare against the trimmed value
    const out = await runCommand("sh", ["-c", `printf %s ${shellQuote(value)}`]);
    expect(out).toBe(value.trim());
  });

  test("single quotes are escaped", () => {
    expect(shellQuote("a'b")).toBe(`'a'\\''b'`);
  });
});

describe.skipIf(!hasWg())("wg helpers", () => {
  const KEY_FORMAT = /^[A-Za-z0-9+/]{43}=$/;

  test("wgGenkey returns a 44-char key", async () => {
    expect(await wgGenkey()).toMatch(KEY_FORMAT);
  });

  test("wgPubkey derives the matching public key", async () => {
    const pub = await wgPubkey("2MFTeIfiwt1UdMfPpkFPZPayaXnJpEG8EZ2M6GKeaGE=");
    expect(pub).toBe("ewGJcV0JRgH3IZ1DBo7gpNETPA0WEuOAzSVaT86iMDE=");
  });

  test("wgPubkey of a generated key has the key format", async () => {
    expect(await wgPubkey(await wgGenkey())).toMatch(KEY_FORMAT);
  });

  test("injection-style key is rejected without side effects", async () => {
    const marker = `/tmp/wgpubkey-injection-${process.pid}`;
    rmSync(marker, { force: true });

    await expect(wgPubkey(`";touch ${marker};echo "`)).rejects.toBeInstanceOf(ShellCommandError);

    expect(existsSync(marker)).toBe(false);
  });
});
