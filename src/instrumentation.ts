/** Next.js runs `register` once when a server instance starts (https://nextjs.org/docs/app/guides/instrumentation). */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const [{ resetAgentConnections }, { db }] = await Promise.all([
    import("~/server/agent/connections"),
    import("~/server/db"),
  ]);
  try {
    await resetAgentConnections(db);
  } catch (error) {
    // e.g. migrations not applied yet: don't keep the app from starting over a stale online flag.
    console.error("startup: failed to reset agent connection state", error);
  }
}
