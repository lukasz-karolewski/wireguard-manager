// @vitest-environment node
import { afterEach, describe, expect, test, vi } from "vitest";

async function loadEnv(overrides: Record<string, string | undefined>) {
  vi.resetModules();
  vi.stubEnv("SKIP_ENV_VALIDATION", "");
  vi.stubEnv("AUTH_URL", "http://localhost:3000");
  vi.stubEnv("DATABASE_URL", "file:./test.db");
  vi.stubEnv("GOOGLE_ID", "id");
  vi.stubEnv("GOOGLE_SECRET", "secret");
  for (const [name, value] of Object.entries(overrides)) vi.stubEnv(name, value);
  return (await import("./env")).env;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("AGENT_SOURCE_IP_CHECK", () => {
  test("is off unless explicitly enabled: x-forwarded-for can be set by the client", async () => {
    const env = await loadEnv({ AGENT_SOURCE_IP_CHECK: undefined });

    expect(env.AGENT_SOURCE_IP_CHECK).toBe("off");
  });

  test("can be turned on for a deployment behind a proxy that appends x-forwarded-for", async () => {
    const env = await loadEnv({ AGENT_SOURCE_IP_CHECK: "on" });

    expect(env.AGENT_SOURCE_IP_CHECK).toBe("on");
  });
});
