import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { UpdateMs365SettingsDto } from './dto/update-ms365-settings.dto';

@Injectable()
export class Ms365SettingsService {
  constructor(private prisma: PrismaService) {}

  private async ensureRow() {
    return this.prisma.ms365Settings.upsert({
      where: { id: 1 },
      update: {},
      create: { id: 1 },
    });
  }

  async get() {
    const row = await this.ensureRow();
    // clientSecret is never sent back to the browser — only whether one is set.
    return {
      enabled: row.enabled,
      tenantId: row.tenantId,
      clientId: row.clientId,
      redirectUri: row.redirectUri,
      clientSecretSet: !!row.clientSecret,
      updatedAt: row.updatedAt,
    };
  }

  async update(dto: UpdateMs365SettingsDto) {
    await this.ensureRow();
    await this.prisma.ms365Settings.update({
      where: { id: 1 },
      data: {
        enabled: dto.enabled,
        tenantId: dto.tenantId,
        clientId: dto.clientId,
        clientSecret: dto.clientSecret === '' ? null : dto.clientSecret,
        redirectUri: dto.redirectUri,
      },
    });
    return this.get();
  }
}
