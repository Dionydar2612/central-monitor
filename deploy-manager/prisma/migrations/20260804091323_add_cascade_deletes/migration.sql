-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_ServiceConfig" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "targetId" INTEGER NOT NULL,
    "serviceName" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ServiceConfig_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "Target" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_ServiceConfig" ("createdAt", "id", "serviceName", "targetId", "updatedAt") SELECT "createdAt", "id", "serviceName", "targetId", "updatedAt" FROM "ServiceConfig";
DROP TABLE "ServiceConfig";
ALTER TABLE "new_ServiceConfig" RENAME TO "ServiceConfig";
CREATE UNIQUE INDEX "ServiceConfig_targetId_serviceName_key" ON "ServiceConfig"("targetId", "serviceName");
CREATE TABLE "new_ServiceConfigFile" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "serviceConfigId" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "filePath" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ServiceConfigFile_serviceConfigId_fkey" FOREIGN KEY ("serviceConfigId") REFERENCES "ServiceConfig" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_ServiceConfigFile" ("createdAt", "filePath", "id", "label", "serviceConfigId") SELECT "createdAt", "filePath", "id", "label", "serviceConfigId" FROM "ServiceConfigFile";
DROP TABLE "ServiceConfigFile";
ALTER TABLE "new_ServiceConfigFile" RENAME TO "ServiceConfigFile";
CREATE UNIQUE INDEX "ServiceConfigFile_serviceConfigId_label_key" ON "ServiceConfigFile"("serviceConfigId", "label");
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
    CONSTRAINT "SshKey_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SshKey_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "Target" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_SshKey" ("createdAt", "encryptedPrivateKey", "encryptedSudoPassword", "fingerprint", "id", "publicKey", "sudoMode", "targetId", "updatedAt", "userId") SELECT "createdAt", "encryptedPrivateKey", "encryptedSudoPassword", "fingerprint", "id", "publicKey", "sudoMode", "targetId", "updatedAt", "userId" FROM "SshKey";
DROP TABLE "SshKey";
ALTER TABLE "new_SshKey" RENAME TO "SshKey";
CREATE UNIQUE INDEX "SshKey_userId_targetId_key" ON "SshKey"("userId", "targetId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
