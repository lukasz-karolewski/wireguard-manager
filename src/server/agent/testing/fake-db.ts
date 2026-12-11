/**
 * In-memory stand-in for the slice of Prisma the agent API uses, so route handlers can be exercised end to end
 * without a native SQLite build. Rows are plain objects; tests assert on them after calling a handler.
 */
type Row = Record<string, unknown>;

export interface FakeAgentWorld {
  agents: Row[];
  releases: Row[];
  settings: { name: string; value: string }[];
  sites: { id: number; interfaceName: string }[];
}

/** Supports equality and the `in`, `not` and `lt` operators. */
const matchesCondition = (value: unknown, condition: unknown) => {
  if (condition === null || typeof condition !== "object") return value === condition;
  if ("in" in condition) return (condition.in as unknown[]).includes(value);
  if ("not" in condition) return value !== condition.not;
  if ("lt" in condition) return (value as number) < (condition.lt as number);
  throw new Error(`fake db: unsupported condition ${JSON.stringify(condition)}`);
};

const matches = (row: Row, where: Row) =>
  Object.entries(where).every(([key, condition]) => matchesCondition(row[key], condition));

const defined = (data: Row) => Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined));

/** Supports a single-field `orderBy` over numeric columns, which is all the agent API needs. */
const sortRows = (rows: Row[], orderBy?: Record<string, "asc" | "desc">) => {
  const [field, direction] = Object.entries(orderBy ?? {})[0] ?? [];
  if (!field) return rows;
  const sign = direction === "desc" ? -1 : 1;
  return [...rows].sort((a, b) => sign * ((a[field] as number) - (b[field] as number)));
};

export function createFakeDb(world: FakeAgentWorld) {
  const updateOne = (rows: Row[], where: Row, data: Row) => {
    const row = rows.find((candidate) => matches(candidate, where));
    if (!row) throw new Error(`fake db: no row matching ${JSON.stringify(where)}`);
    return Object.assign(row, defined(data));
  };

  const updateMany = (rows: Row[], where: Row, data: Row) => {
    const matching = rows.filter((row) => matches(row, where));
    for (const row of matching) Object.assign(row, defined(data));
    return { count: matching.length };
  };

  const fakeDb = {
    $transaction: <T>(fn: (tx: unknown) => Promise<T>) => fn(fakeDb),
    agent: {
      findUnique: async ({ where }: { where: Row }) => world.agents.find((agent) => matches(agent, where)) ?? null,
      update: async ({ data, where }: { data: Row; where: Row }) => updateOne(world.agents, where, data),
      updateMany: async ({ data, where }: { data: Row; where: Row }) => updateMany(world.agents, where, data),
    },
    release: {
      findFirst: async ({ orderBy, where }: { orderBy?: Record<string, "asc" | "desc">; where: Row }) => {
        const release = sortRows(
          world.releases.filter((candidate) => matches(candidate, where)),
          orderBy,
        )[0];
        if (!release) return null;
        return { ...release, Site: world.sites.find((site) => site.id === release.SiteId) };
      },
      findMany: async ({ where }: { where: Row }) => world.releases.filter((release) => matches(release, where)),
      update: async ({ data, where }: { data: Row; where: Row }) => updateOne(world.releases, where, data),
      updateMany: async ({ data, where }: { data: Row; where: Row }) => updateMany(world.releases, where, data),
    },
    settings: {
      findUnique: async ({ where }: { where: Row }) =>
        world.settings.find((setting) => matches(setting, where)) ?? null,
    },
  };
  return fakeDb;
}
