-- Site keys live on the site (ADR 0001): the public key is optional until an agent enrolls, and an
-- unknown key is NULL, never "".
-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Site" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "name" TEXT NOT NULL,
    "listenPort" INTEGER NOT NULL DEFAULT 51820,
    "privateKey" TEXT,
    "publicKey" TEXT,
    "endpointAddress" TEXT NOT NULL,
    "DNS" TEXT,
    "piholeDNS" TEXT,
    "localAddresses" TEXT NOT NULL,
    "postUp" TEXT,
    "postDown" TEXT,
    "interfaceName" TEXT NOT NULL DEFAULT 'wg0'
);
INSERT INTO "new_Site" ("DNS", "createdAt", "endpointAddress", "id", "interfaceName", "listenPort", "localAddresses", "name", "piholeDNS", "postDown", "postUp", "privateKey", "publicKey", "updatedAt") SELECT "DNS", "createdAt", "endpointAddress", "id", "interfaceName", "listenPort", "localAddresses", "name", "piholeDNS", "postDown", "postUp", NULLIF("privateKey", ''), NULLIF("publicKey", ''), "updatedAt" FROM "Site";
DROP TABLE "Site";
ALTER TABLE "new_Site" RENAME TO "Site";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
