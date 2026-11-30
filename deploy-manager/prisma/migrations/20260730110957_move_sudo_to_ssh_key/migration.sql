/*
  Warnings:

  - You are about to drop the column `encryptedSudoPassword` on the `Target` table. All the data in the column will be lost.
  - You are about to drop the column `sudoMode` on the `Target` table. All the data in the column will be lost.

*/
-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_SshKey" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "userId" INTEGER NOT NULL,
    "targetId" INTEGER NOT NULL,
    "publicKey" TEXT NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "encryptedPrivateKey" TEXT NOT NULL,
    "sudoMode" TEXT NOT NULL DEFAULT 'none',
    "encryptedSudoPassword" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "SshKey_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "SshKey_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "Target" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_SshKey" ("createdAt", "encryptedPrivateKey", "fingerprint", "id", "publicKey", "targetId", "updatedAt", "userId") SELECT "createdAt", "encryptedPrivateKey", "fingerprint", "id", "publicKey", "targetId", "updatedAt", "userId" FROM "SshKey";
DROP TABLE "SshKey";
ALTER TABLE "new_SshKey" RENAME TO "SshKey";
CREATE UNIQUE INDEX "SshKey_userId_targetId_key" ON "SshKey"("userId", "targetId");
CREATE TABLE "new_Target" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "name" TEXT NOT NULL,
    "host" TEXT NOT NULL,
    "port" INTEGER NOT NULL DEFAULT 22,
    "sshUsername" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_Target" ("createdAt", "host", "id", "name", "port", "sshUsername", "updatedAt") SELECT "createdAt", "host", "id", "name", "port", "sshUsername", "updatedAt" FROM "Target";
DROP TABLE "Target";
ALTER TABLE "new_Target" RENAME TO "Target";
CREATE UNIQUE INDEX "Target_name_key" ON "Target"("name");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
