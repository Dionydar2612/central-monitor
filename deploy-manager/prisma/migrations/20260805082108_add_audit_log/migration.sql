-- CreateTable
CREATE TABLE "AuditLog" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "userId" INTEGER NOT NULL,
    "userEmail" TEXT NOT NULL,
    "authProvider" TEXT NOT NULL,
    "operationType" TEXT NOT NULL,
    "targetId" INTEGER,
    "targetName" TEXT,
    "detail" TEXT,
    "cmTicket" TEXT,
    "result" TEXT NOT NULL DEFAULT 'running',
    "errorSummary" TEXT,
    "startedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" DATETIME
);
