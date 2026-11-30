-- AlterTable
ALTER TABLE "Target" ADD COLUMN "composeFilePath" TEXT;

-- CreateTable
CREATE TABLE "ServiceConfig" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "targetId" INTEGER NOT NULL,
    "serviceName" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ServiceConfig_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "Target" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ServiceConfigFile" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "serviceConfigId" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "filePath" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ServiceConfigFile_serviceConfigId_fkey" FOREIGN KEY ("serviceConfigId") REFERENCES "ServiceConfig" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "ServiceConfig_targetId_serviceName_key" ON "ServiceConfig"("targetId", "serviceName");

-- CreateIndex
CREATE UNIQUE INDEX "ServiceConfigFile_serviceConfigId_label_key" ON "ServiceConfigFile"("serviceConfigId", "label");
