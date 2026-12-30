-- AlterTable
ALTER TABLE "Client" ADD COLUMN "presharedKey" TEXT;

-- CreateTable
CREATE TABLE "SitePresharedKey" (
    "siteAId" INTEGER NOT NULL,
    "siteBId" INTEGER NOT NULL,
    "presharedKey" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,

    PRIMARY KEY ("siteAId", "siteBId"),
    CONSTRAINT "SitePresharedKey_siteAId_fkey" FOREIGN KEY ("siteAId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SitePresharedKey_siteBId_fkey" FOREIGN KEY ("siteBId") REFERENCES "Site" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
