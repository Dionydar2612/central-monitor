-- Import image สำเร็จรูป (docker load) แทนการ build (Deploy Manager v1.5)
-- profile เดิมทั้งหมด = build
ALTER TABLE "BuildProfile" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'build';
ALTER TABLE "BuildProfile" ADD COLUMN "imageName" TEXT;
ALTER TABLE "BuildJob" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'build';
