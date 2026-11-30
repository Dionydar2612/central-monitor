import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class TargetService {
  constructor(private prisma: PrismaService) {}

  create(data: {
    name: string;
    host: string;
    port?: number;
    sshUsername: string;
    composeFilePath?: string;
  }) {
    return this.prisma.target.create({
      data: { ...data, port: data.port ?? 22 },
    });
  }

  update(
    id: number,
    data: Partial<{
      name: string;
      host: string;
      port: number;
      sshUsername: string;
      composeFilePath: string;
    }>,
  ) {
    return this.prisma.target.update({ where: { id }, data });
  }

  findAll() {
    return this.prisma.target.findMany();
  }

  remove(id: number) {
    return this.prisma.target.delete({ where: { id } });
  }
}
