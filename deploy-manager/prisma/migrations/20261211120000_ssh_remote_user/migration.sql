-- My SSH Keys: user บนเครื่องปลายทาง (ต่อ key / ต่อการเลือกของผู้ใช้)
ALTER TABLE "SshKey" ADD COLUMN "remoteUser" TEXT;
ALTER TABLE "SshKeyChoice" ADD COLUMN "remoteUser" TEXT;
