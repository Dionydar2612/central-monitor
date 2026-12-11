-- My SSH Keys: user บนเครื่องปลายทางที่ key นี้ใช้ login
ALTER TABLE "SshKey" ADD COLUMN "remoteUser" TEXT;
