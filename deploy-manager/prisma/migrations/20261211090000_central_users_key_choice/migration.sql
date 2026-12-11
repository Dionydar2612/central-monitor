-- ผู้ใช้เดียวกับ Central Monitor + เลือก SSH key ของใครใช้กับแต่ละเครื่อง
ALTER TABLE "User" ADD COLUMN "centralUsername" TEXT;
CREATE UNIQUE INDEX "User_centralUsername_key" ON "User"("centralUsername");

CREATE TABLE "SshKeyChoice" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "userId" INTEGER NOT NULL,
    "targetId" INTEGER NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'own',
    "sourceUserId" INTEGER,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "SshKeyChoice_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "SshKeyChoice_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "Target" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "SshKeyChoice_userId_targetId_key" ON "SshKeyChoice"("userId", "targetId");
