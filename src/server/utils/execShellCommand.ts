import { spawn } from "node:child_process";

export interface ShellCommandErrorInfo {
  cmd: string;
  code?: null | number;
  stderr?: string;
  stdout?: string;
}

export class ShellCommandError extends Error {
  cmd: string;
  code?: null | number;
  stderr?: string;
  stdout?: string;
  constructor(message: string, info: ShellCommandErrorInfo) {
    super(message);
    this.name = "ShellCommandError";
    this.code = info.code;
    this.cmd = info.cmd;
    this.stderr = info.stderr;
    this.stdout = info.stdout;
  }
}

const MAX_OUTPUT_BYTES = 10 * 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 60_000;

interface RunCommandOptions {
  /** Data written to the child's stdin (e.g. secrets — never put them in argv). */
  input?: string;
  /** Kill the process and reject after this many ms. Defaults to 60s. */
  timeoutMs?: number;
}

/**
 * Runs an executable directly (no shell), so arguments are never interpreted as shell syntax.
 * Only the executable name is logged — arguments and stdin may contain secrets.
 */
export function runCommand(file: string, args: readonly string[] = [], options: RunCommandOptions = {}) {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(file, args, { shell: false, stdio: ["pipe", "pipe", "pipe"] });

    let stdout = "";
    let stderr = "";
    let outputBytes = 0;
    let settled = false;

    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      fail(`Command timed out after ${timeoutMs}ms: ${file}`, null);
    }, timeoutMs);

    const fail = (message: string, code: null | number) => {
      clearTimeout(timer);
      if (settled) return;
      settled = true;
      const tail = (input: string) => input.trim().split("\n").slice(-10).join("\n");
      const output = tail(stderr) || tail(stdout);
      const err = new ShellCommandError(`${message}${output ? `\n--- output ---\n${output}` : ""}`, {
        cmd: file,
        code,
        stderr,
        stdout,
      });
      console.error("Command failed:", file, code);
      reject(err);
    };

    const collect = (chunk: Buffer, target: "stderr" | "stdout") => {
      outputBytes += chunk.length;
      if (outputBytes > MAX_OUTPUT_BYTES) {
        child.kill();
        fail(`Command output exceeded limit: ${file}`, null);
        return;
      }
      if (target === "stdout") stdout += chunk.toString("utf8");
      else stderr += chunk.toString("utf8");
    };

    child.stdout.on("data", (chunk: Buffer) => collect(chunk, "stdout"));
    child.stderr.on("data", (chunk: Buffer) => collect(chunk, "stderr"));
    child.on("error", (error) => fail(`Failed to start command ${file}: ${error.message}`, null));
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        fail(`Command failed${code === null ? "" : ` (code ${code})`}: ${file}`, code);
        return;
      }
      if (settled) return;
      settled = true;
      resolve((stdout || stderr).trim());
    });

    // Ignore EPIPE if the child exits before consuming stdin; the exit code reports the failure.
    child.stdin.on("error", () => {});
    child.stdin.end(options.input ?? "");
  });
}

/** Quotes a value for safe inclusion in a POSIX shell command line (e.g. a remote ssh command). */
export function shellQuote(value: string) {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

export function wgGenkey() {
  return runCommand("wg", ["genkey"]);
}

export function wgPubkey(privateKey: string) {
  return runCommand("wg", ["pubkey"], { input: `${privateKey}\n` });
}
