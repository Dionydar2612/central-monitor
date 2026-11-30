/*
  Warnings:

  - You are about to drop the column `filePath` on the `ServiceConfigFile` table. All the data in the column will be lost.
  - You are about to drop the column `label` on the `ServiceConfigFile` table. All the data in the column will be lost.
  - Added the required column `configDirPath` to the `ServiceConfig` table without a default value. This is not possible if the table is not empty.
  - Added the required column `filename` to the `ServiceConfigFile` table without a default value. This is not possible if the table is not empty.

*/
-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_ServiceConfig" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "targetId" INTEGER NOT NULL,
    "serviceName" TEXT NOT NULL,
    "configDirPath" TEXT NOT NULL,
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
    "filename" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ServiceConfigFile_serviceConfigId_fkey" FOREIGN KEY ("serviceConfigId") REFERENCES "ServiceConfig" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
INSERT INTO "new_ServiceConfigFile" ("createdAt", "id", "serviceConfigId") SELECT "createdAt", "id", "serviceConfigId" FROM "ServiceConfigFile";
DROP TABLE "ServiceConfigFile";
ALTER TABLE "new_ServiceConfigFile" RENAME TO "ServiceConfigFile";
CREATE UNIQUE INDEX "ServiceConfigFile_serviceConfigId_filename_key" ON "ServiceConfigFile"("serviceConfigId", "filename");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
