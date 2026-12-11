-- CreateTable
CREATE TABLE "Agent" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "siteId" INTEGER NOT NULL,
    "credentialHash" TEXT NOT NULL,
    "version" TEXT,
    "lastSeenAt" DATETIME,
    "connected" BOOLEAN NOT NULL DEFAULT false,
    "appliedReleaseId" INTEGER,
    "appliedHash" TEXT,
    "lastApplyStatus" TEXT,
    "lastApplyError" TEXT,
    "lastApplyAt" DATETIME,
    "driftDetected" BOOLEAN NOT NULL DEFAULT false,
    "peerStatus" JSONB,
    "rollbackTimeoutSeconds" INTEGER NOT NULL DEFAULT 90,
    "enrolledAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" DATETIME,
    CONSTRAINT "Agent_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Agent_appliedReleaseId_fkey" FOREIGN KEY ("appliedReleaseId") REFERENCES "Release" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Release" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "SiteId" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT NOT NULL,
    "hash" TEXT NOT NULL,
    "data" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "appliedAt" DATETIME,
    CONSTRAINT "Release_SiteId_fkey" FOREIGN KEY ("SiteId") REFERENCES "Site" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Release_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_Release" ("SiteId", "createdAt", "createdById", "data", "hash", "id") SELECT "SiteId", "createdAt", "createdById", "data", "hash", "id" FROM "Release";
DROP TABLE "Release";
ALTER TABLE "new_Release" RENAME TO "Release";
CREATE INDEX "Release_hash_idx" ON "Release"("hash");
CREATE TABLE "new_Site" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    "name" TEXT NOT NULL,
    "listenPort" INTEGER NOT NULL DEFAULT 51820,
    "privateKey" TEXT,
    "publicKey" TEXT NOT NULL,
    "endpointAddress" TEXT NOT NULL,
    "DNS" TEXT,
    "piholeDNS" TEXT,
    "localAddresses" TEXT NOT NULL,
    "postUp" TEXT,
    "postDown" TEXT,
    "interfaceName" TEXT NOT NULL DEFAULT 'wg0'
);
-- configPath -> interfaceName: keep the interface of "/etc/wireguard/<iface>.conf" paths, otherwise default to wg0.
INSERT INTO "new_Site" ("DNS", "createdAt", "endpointAddress", "id", "listenPort", "localAddresses", "name", "piholeDNS", "postDown", "postUp", "privateKey", "publicKey", "updatedAt", "interfaceName") SELECT "DNS", "createdAt", "endpointAddress", "id", "listenPort", "localAddresses", "name", "piholeDNS", "postDown", "postUp", "privateKey", "publicKey", "updatedAt",
    CASE
        WHEN "configPath" LIKE '/etc/wireguard/%.conf'
            AND instr(substr("configPath", 16), '/') = 0
            AND length("configPath") BETWEEN 21 AND 35
        THEN substr("configPath", 16, length("configPath") - 20)
        ELSE 'wg0'
    END
FROM "Site";
DROP TABLE "Site";
ALTER TABLE "new_Site" RENAME TO "Site";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "Agent_siteId_key" ON "Agent"("siteId");

-- CreateIndex
CREATE UNIQUE INDEX "Agent_credentialHash_key" ON "Agent"("credentialHash");

