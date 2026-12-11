// Data cleanup that runs right after `prisma migrate deploy` (docker-compose.yaml, `npm run db:deploy`).
//
// Releases stored before configs were rendered key-less (ADR 0001) hold the site's `PrivateKey`. The database
// must not keep site private keys, and no agent may be handed such a release, so this strips the key line,
// recomputes the hash over the remaining bytes and marks the release `superseded`. Idempotent: a second run
// finds nothing to do.
//
// Dependency-free on purpose (node:sqlite + node:crypto): the release image ships only the Prisma CLI next to
// the app, not its node_modules.
import crypto from "node:crypto";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";

const PRIVATE_KEY_LINE = /^[ \t]*PrivateKey[ \t]*=.*(?:\r?\n|$)/gim;

/**
 * Strips `PrivateKey` lines from every release still holding one and marks those releases superseded.
 * @param {import("node:sqlite").DatabaseSync} db
 * @returns {number} how many releases were cleaned
 */
export function cleanupLegacyReleases(db) {
  const candidates = /** @type {{ id: number; data: string }[]} */ (
    db.prepare(`SELECT "id", "data" FROM "Release" WHERE "data" LIKE '%PrivateKey%'`).all()
  );
  const legacy = candidates.filter((release) => new RegExp(PRIVATE_KEY_LINE.source, "im").test(release.data));
  if (legacy.length === 0) return 0;

  const update = db.prepare(`UPDATE "Release" SET "data" = ?, "hash" = ?, "status" = 'superseded' WHERE "id" = ?`);
  db.exec("BEGIN");
  try {
    for (const release of legacy) {
      const data = release.data.replace(PRIVATE_KEY_LINE, "");
      update.run(data, crypto.createHash("sha256").update(data).digest("hex"), release.id);
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return legacy.length;
}

/** `file:./db/prod.db` -> absolute path, relative paths resolved against the working directory (as Prisma does). */
function databasePath(url) {
  if (!url?.startsWith("file:")) throw new Error(`DATABASE_URL must be a SQLite file: URL, got ${url ?? "nothing"}`);
  return path.resolve(process.cwd(), url.slice("file:".length).split("?")[0]);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const db = new DatabaseSync(databasePath(process.env.DATABASE_URL));
  try {
    const cleaned = cleanupLegacyReleases(db);
    console.log(`cleanup-legacy-releases: ${cleaned} release(s) stripped of a private key and marked superseded`);
  } finally {
    db.close();
  }
}
