import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class BuildProfileService {
  constructor(private prisma: PrismaService) {}

  listForTarget(targetId: number) {
    return this.prisma.buildProfile.findMany({
      where: { targetId },
      orderBy: { label: 'asc' },
    });
  }

  upsert(targetId: number, label: string, scriptPath: string) {
    return this.prisma.buildProfile.upsert({
      where: { targetId_label: { targetId, label } },
      update: { scriptPath },
      create: { targetId, label, scriptPath },
    });
  }

  async remove(targetId: number, label: string) {
    await this.prisma.buildProfile
      .delete({ where: { targetId_label: { targetId, label } } })
      .catch(() => undefined);
    return { deleted: true };
  }
}
