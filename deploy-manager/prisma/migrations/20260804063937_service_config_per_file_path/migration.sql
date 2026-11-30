/*
  Warnings:

  - You are about to drop the column `configDirPath` on the `ServiceConfig` table. All the data in the column will be lost.
  - You are about to drop the column `filename` on the `ServiceConfigFile` table. All the data in the column will be lost.
  - Added the required column `filePath` to the `ServiceConfigFile` table without a default value. This is not possible if the table is not empty.
  - Added the required column `label` to the `ServiceConfigFile` table without a default value. This is not possible if the table is not empty.

*/
-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_ServiceConfig" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "targetId" INTEGER NOT NULL,
    "serviceName" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ServiceConfig_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "Target" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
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
    CONSTRAINT "ServiceConfigFile_serviceConfigId_fkey" FOREIGN KEY ("serviceConfigId") REFERENCES "ServiceConfig" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_ServiceConfigFile" ("createdAt", "id", "serviceConfigId") SELECT "createdAt", "id", "serviceConfigId" FROM "ServiceConfigFile";
DROP TABLE "ServiceConfigFile";
ALTER TABLE "new_ServiceConfigFile" RENAME TO "ServiceConfigFile";
CREATE UNIQUE INDEX "ServiceConfigFile_serviceConfigId_label_key" ON "ServiceConfigFile"("serviceConfigId", "label");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
