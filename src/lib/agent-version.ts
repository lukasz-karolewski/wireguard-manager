/**
 * First agent release that can update itself: it understands the `settings` and `update` events
 * (docs/adr/0002-agent-self-update.md).
 */
const FIRST_SELF_UPDATING = [0, 1, 3] as const;

/**
 * First agent release that clears a preshared key which is no longer in the config, including when it rolls back
 * (docs/adr/0003-preshared-keys.md).
 */
const FIRST_CLEARING_PRESHARED_KEYS = [0, 1, 4] as const;

/** Whether an agent reporting this version (its release tag, e.g. `agent-v0.1.3`) can update itself. */
export function canSelfUpdate(version: string | null): boolean {
  return isAtLeast(version, FIRST_SELF_UPDATING);
}

/** Whether preshared keys can be changed safely on a site whose agent reports this version. */
export function canChangePresharedKeys(version: string | null): boolean {
  return isAtLeast(version, FIRST_CLEARING_PRESHARED_KEYS);
}

function isAtLeast(version: string | null, minimumVersion: readonly [number, number, number]): boolean {
  const match = /^agent-v(\d+)\.(\d+)\.(\d+)$/.exec(version ?? "");
  if (!match) return false;
  for (const [index, minimum] of minimumVersion.entries()) {
    const part = Number(match[index + 1]);
    if (part !== minimum) return part > minimum;
  }
  return true;
}
