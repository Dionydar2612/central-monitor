import { BadRequestException, Injectable } from '@nestjs/common';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';

// ชื่อ image ปลายทาง (ไม่มี tag) เช่น tqinsight_web_be · registry.local:5000/team/web
export const IMAGE_NAME_RE = /^([a-z0-9.-]+(:[0-9]+)?\/)?[a-z0-9]+([._-][a-z0-9]+)*(\/[a-z0-9]+([._-][a-z0-9]+)*)*$/;

@Injectable()
export class BuildProfileService {
  constructor(
    private prisma: PrismaService,
    private audit: AuditService,
  ) {}

  listForTarget(targetId: number) {
    return this.prisma.buildProfile.findMany({
      where: { targetId },
      orderBy: { label: 'asc' },
    });
  }

  async upsert(userId: number, targetId: number, dto: { label: string; kind?: string; scriptPath?: string; imageName?: string }) {
    const label = dto.label.trim();
    const kind = dto.kind === 'import' ? 'import' : 'build';
    const scriptPath = (dto.scriptPath ?? '').trim();
    const imageName = (dto.imageName ?? '').trim();
    if (kind === 'build' && (!scriptPath.startsWith('/') || /[\r\n]/.test(scriptPath))) {
      throw new BadRequestException('Build script ต้องเป็น absolute path');
    }
    if (kind === 'import') {
      if (!IMAGE_NAME_RE.test(imageName) || imageName.length > 200) {
        throw new BadRequestException('ชื่อ image ไม่ถูกต้อง (ตัวเล็ก ตัวเลข . _ - / ไม่ต้องใส่ tag) เช่น tqinsight_web_be');
      }
    }
    const data = kind === 'build' ? { kind, scriptPath, imageName: null } : { kind, scriptPath: '', imageName };
    const target = await this.prisma.target.findUnique({ where: { id: targetId } });
    const old = await this.prisma.buildProfile.findUnique({ where: { targetId_label: { targetId, label } } });
    const show = (p: { kind: string; scriptPath: string; imageName: string | null }) =>
      p.kind === 'import' ? `import -> ${p.imageName}:<tag>` : `build script ${p.scriptPath}`;
    return this.audit.wrap(
      {
        userId,
        operationType: 'buildprofile.upsert',
        targetId,
        targetName: target?.name,
        detail: `${label}: ${old ? `${show(old)} -> ` : ''}${show(data)}`,
      },
      () =>
        this.prisma.buildProfile.upsert({
          where: { targetId_label: { targetId, label } },
          update: data,
          create: { targetId, label, ...data },
        }),
    );
  }

  async remove(userId: number, targetId: number, label: string) {
    const old = await this.prisma.buildProfile.findUnique({ where: { targetId_label: { targetId, label } } });
    if (!old) return { deleted: true };
    const target = await this.prisma.target.findUnique({ where: { id: targetId } });
    return this.audit.wrap(
      {
        userId,
        operationType: 'buildprofile.remove',
        targetId,
        targetName: target?.name,
        detail: `${label}: ${old.kind === 'import' ? `import -> ${old.imageName}` : old.scriptPath}`,
      },
      async () => {
        await this.prisma.buildProfile.delete({ where: { id: old.id } });
        return { deleted: true };
      },
    );
  }
}
