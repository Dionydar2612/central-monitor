/*
  Warnings:

  - You are about to drop the column `buildScriptPath` on the `Target` table. All the data in the column will be lost.
  - Added the required column `buildProfileId` to the `BuildJob` table without a default value. This is not possible if the table is not empty.

*/
-- CreateTable
CREATE TABLE "BuildProfile" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "targetId" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "scriptPath" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "BuildProfile_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "Target" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_BuildJob" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "targetId" INTEGER NOT NULL,
    "buildProfileId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "tag" TEXT NOT NULL,
    "sourceName" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'running',
    "exitCode" INTEGER,
    "log" TEXT NOT NULL DEFAULT '',
    "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" DATETIME,
    CONSTRAINT "BuildJob_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "Target" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "BuildJob_buildProfileId_fkey" FOREIGN KEY ("buildProfileId") REFERENCES "BuildProfile" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "BuildJob_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_BuildJob" ("exitCode", "finishedAt", "id", "log", "sourceName", "startedAt", "status", "tag", "targetId", "userId") SELECT "exitCode", "finishedAt", "id", "log", "sourceName", "startedAt", "status", "tag", "targetId", "userId" FROM "BuildJob";
DROP TABLE "BuildJob";
ALTER TABLE "new_BuildJob" RENAME TO "BuildJob";
CREATE TABLE "new_Target" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "name" TEXT NOT NULL,
    "host" TEXT NOT NULL,
    "port" INTEGER NOT NULL DEFAULT 22,
    "sshUsername" TEXT NOT NULL,
    "composeFilePath" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_Target" ("composeFilePath", "createdAt", "host", "id", "name", "port", "sshUsername", "updatedAt") SELECT "composeFilePath", "createdAt", "host", "id", "name", "port", "sshUsername", "updatedAt" FROM "Target";
DROP TABLE "Target";
ALTER TABLE "new_Target" RENAME TO "Target";
CREATE UNIQUE INDEX "Target_name_key" ON "Target"("name");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE UNIQUE INDEX "BuildProfile_targetId_label_key" ON "BuildProfile"("targetId", "label");
