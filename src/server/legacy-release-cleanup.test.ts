// @vitest-environment node
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, describe, expect, test } from "vitest";

import { cleanupLegacyReleases } from "../../prisma/cleanup-legacy-releases.mjs";
import { readFixture } from "./agent/testing/fixtures";

const sha256 = (text: string) => crypto.createHash("sha256").update(text).digest("hex");

const KEYLESS = readFixture("site-config.conf");
const KEYED = readFixture("site-config.injected.conf");
/** How releases looked before key-less rendering: indented lines, key in the middle of the interface. */
const KEYED_INDENTED =
  "[Interface]\n    Address = 10.13.2.1/16\n    PrivateKey = c2l0ZVByaXZhdGVLZXk=\n    ListenPort = 51820\n";

let db: DatabaseSync;

function insertRelease(id: number, data: string, status = "pending") {
  db.prepare(`INSERT INTO "Release" ("id", "SiteId", "hash", "data", "status") VALUES (?, 1, ?, ?, ?)`).run(
    id,
    sha256(data),
    data,
    status,
  );
}

const release = (id: number) =>
  db.prepare(`SELECT "data", "hash", "status" FROM "Release" WHERE "id" = ?`).get(id) as {
    data: string;
    hash: string;
    status: string;
  };

beforeEach(() => {
  db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE "Release" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "SiteId" INTEGER NOT NULL,
    "hash" TEXT NOT NULL,
    "data" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "error" TEXT
  )`);
});

describe("legacy release cleanup", () => {
  test("strips the private key from releases stored before key-less rendering and rehashes them", () => {
    insertRelease(1, KEYED);
    insertRelease(2, KEYED_INDENTED);

    expect(cleanupLegacyReleases(db)).toBe(2);

    expect(release(1)).toEqual({ data: KEYLESS, hash: readFixture("site-config.sha256"), status: "superseded" });
    expect(release(2).data).toBe("[Interface]\n    Address = 10.13.2.1/16\n    ListenPort = 51820\n");
    expect(release(2).hash).toBe(sha256(release(2).data));
    expect(JSON.stringify(db.prepare(`SELECT * FROM "Release"`).all())).not.toMatch(/PrivateKey/i);
  });

  test("leaves key-less releases untouched", () => {
    insertRelease(3, KEYLESS, "applied");

    expect(cleanupLegacyReleases(db)).toBe(0);

    expect(release(3)).toEqual({ data: KEYLESS, hash: sha256(KEYLESS), status: "applied" });
  });

  test("is idempotent", () => {
    insertRelease(1, KEYED);
    cleanupLegacyReleases(db);
    const afterFirstRun = release(1);

    expect(cleanupLegacyReleases(db)).toBe(0);
    expect(release(1)).toEqual(afterFirstRun);
  });
});
