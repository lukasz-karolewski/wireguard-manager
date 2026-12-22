/**
 * First agent release that can update itself: it understands the `settings` and `update` events
 * (docs/adr/0002-agent-self-update.md).
 */
const FIRST_SELF_UPDATING = [0, 1, 3] as const;

/** Whether an agent reporting this version (its release tag, e.g. `agent-v0.1.3`) can update itself. */
export function canSelfUpdate(version: string | null): boolean {
  const match = /^agent-v(\d+)\.(\d+)\.(\d+)$/.exec(version ?? "");
  if (!match) return false;
  for (const [index, minimum] of FIRST_SELF_UPDATING.entries()) {
    const part = Number(match[index + 1]);
    if (part !== minimum) return part > minimum;
  }
  return true;
}
