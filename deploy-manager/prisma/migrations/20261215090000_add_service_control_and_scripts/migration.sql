-- Service Control + Script Runner (Deploy Manager v1.1)
CREATE TABLE "ManagedService" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "targetId" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "startCommand" TEXT,
    "stopCommand" TEXT,
    "restartCommand" TEXT,
    "statusCommand" TEXT,
    "useSudo" BOOLEAN NOT NULL DEFAULT false,
    "timeoutSec" INTEGER NOT NULL DEFAULT 60,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ManagedService_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "Target" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "ScriptDefinition" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "targetId" INTEGER NOT NULL,
    "label" TEXT NOT NULL,
    "description" TEXT,
    "scriptPath" TEXT NOT NULL,
    "workingDir" TEXT,
    "useSudo" BOOLEAN NOT NULL DEFAULT false,
    "timeoutMin" INTEGER NOT NULL DEFAULT 30,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ScriptDefinition_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "Target" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE TABLE "ScriptJob" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "scriptId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "cmTicket" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'running',
    "exitCode" INTEGER,
    "log" TEXT NOT NULL DEFAULT '',
    "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" DATETIME,
    CONSTRAINT "ScriptJob_scriptId_fkey" FOREIGN KEY ("scriptId") REFERENCES "ScriptDefinition" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ScriptJob_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "ManagedService_targetId_name_key" ON "ManagedService"("targetId", "name");
CREATE UNIQUE INDEX "ScriptDefinition_targetId_label_key" ON "ScriptDefinition"("targetId", "label");
