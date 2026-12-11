-- ผู้ใช้เดียวกับ Central Monitor (login / SSO ผ่าน central ผูกด้วย centralUsername)
ALTER TABLE "User" ADD COLUMN "centralUsername" TEXT;
CREATE UNIQUE INDEX "User_centralUsername_key" ON "User"("centralUsername");
