-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Target" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "name" TEXT NOT NULL,
    "host" TEXT NOT NULL,
    "port" INTEGER NOT NULL DEFAULT 22,
    "sshUsername" TEXT NOT NULL,
    "sudoMode" TEXT NOT NULL DEFAULT 'none',
    "encryptedSudoPassword" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_Target" ("createdAt", "host", "id", "name", "port", "sshUsername", "updatedAt") SELECT "createdAt", "host", "id", "name", "port", "sshUsername", "updatedAt" FROM "Target";
DROP TABLE "Target";
ALTER TABLE "new_Target" RENAME TO "Target";
CREATE UNIQUE INDEX "Target_name_key" ON "Target"("name");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
