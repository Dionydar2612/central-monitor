import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { CreateUserDto } from './dto/create-user.dto';
import { UpdateUserDto } from './dto/update-user.dto';

const SAFE_SELECT = {
  id: true,
  email: true,
  displayName: true,
  role: true,
  authProvider: true,
  localLoginEnabled: true,
  ms365LoginEnabled: true,
  ms365LinkedEmail: true,
  failedLoginCount: true,
  lockedUntil: true,
  createdAt: true,
  updatedAt: true,
} as const;

@Injectable()
export class UserService {
  constructor(
    private prisma: PrismaService,
    private auditService: AuditService,
  ) {}

  list() {
    return this.prisma.user.findMany({
      select: SAFE_SELECT,
      orderBy: { createdAt: 'asc' },
    });
  }

  async create(dto: CreateUserDto, actorUserId: number) {
    const existing = await this.prisma.user.findUnique({ where: { email: dto.email } });
    if (existing) {
      throw new ConflictException('มีผู้ใช้ email นี้อยู่แล้ว');
    }

    return this.auditService.wrap(
      {
        userId: actorUserId,
        operationType: 'user.create',
        detail: `${dto.email} (role=${dto.role})`,
      },
      async () => {
        const passwordHash = await bcrypt.hash(dto.password, 12);
        return this.prisma.user.create({
          data: {
            email: dto.email,
            displayName: dto.displayName,
            role: dto.role,
            passwordHash,
            localLoginEnabled: dto.localLoginEnabled ?? true,
            ms365LoginEnabled: dto.ms365LoginEnabled ?? false,
            ms365LinkedEmail: dto.ms365LinkedEmail,
          },
          select: SAFE_SELECT,
        });
      },
    );
  }

  async update(id: number, dto: UpdateUserDto, currentUserId: number) {
    const target = await this.prisma.user.findUnique({ where: { id } });
    if (!target) throw new NotFoundException('ไม่พบผู้ใช้นี้');

    const isSelf = id === currentUserId;
    if (isSelf && (dto.role !== undefined || dto.localLoginEnabled !== undefined)) {
      throw new BadRequestException(
        'ไม่สามารถแก้ไข role หรือสถานะ local login ของบัญชีตัวเองได้ — ให้ admin ท่านอื่นดำเนินการแทน',
      );
    }

    if (dto.role !== undefined && target.role === 'ADMIN' && dto.role !== 'ADMIN') {
      const adminCount = await this.prisma.user.count({ where: { role: 'ADMIN' } });
      if (adminCount <= 1) {
        throw new BadRequestException('ไม่สามารถลด role ของ admin คนสุดท้ายในระบบได้');
      }
    }

    return this.prisma.user.update({
      where: { id },
      data: {
        displayName: dto.displayName,
        role: dto.role,
        localLoginEnabled: dto.localLoginEnabled,
        ms365LoginEnabled: dto.ms365LoginEnabled,
        ms365LinkedEmail: dto.ms365LinkedEmail,
      },
      select: SAFE_SELECT,
    });
  }

  async resetPassword(id: number, newPassword: string) {
    const target = await this.prisma.user.findUnique({ where: { id } });
    if (!target) throw new NotFoundException('ไม่พบผู้ใช้นี้');
    const passwordHash = await bcrypt.hash(newPassword, 12);
    await this.prisma.user.update({
      where: { id },
      data: { passwordHash, failedLoginCount: 0, lockedUntil: null },
    });
    return { reset: true };
  }

  async unlock(id: number) {
    const target = await this.prisma.user.findUnique({ where: { id } });
    if (!target) throw new NotFoundException('ไม่พบผู้ใช้นี้');
    await this.prisma.user.update({
      where: { id },
      data: { failedLoginCount: 0, lockedUntil: null },
    });
    return { unlocked: true };
  }

  async remove(id: number, currentUserId: number) {
    if (id === currentUserId) {
      throw new BadRequestException('ไม่สามารถลบบัญชีตัวเองได้');
    }
    const target = await this.prisma.user.findUnique({ where: { id } });
    if (!target) throw new NotFoundException('ไม่พบผู้ใช้นี้');
    if (target.role === 'ADMIN') {
      const adminCount = await this.prisma.user.count({ where: { role: 'ADMIN' } });
      if (adminCount <= 1) {
        throw new BadRequestException('ไม่สามารถลบ admin คนสุดท้ายในระบบได้');
      }
    }

    return this.auditService.wrap(
      {
        userId: currentUserId,
        operationType: 'user.delete',
        detail: `${target.email} (role=${target.role})`,
      },
      async () => {
        await this.prisma.user.delete({ where: { id } });
        return { deleted: true };
      },
    );
  }
}
