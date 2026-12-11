import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { PAGES_KEY } from '../decorators/page.decorator';

@Injectable()
export class PageGuard implements CanActivate {
  constructor(private reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const pages = this.reflector.getAllAndOverride<string[]>(PAGES_KEY, [context.getHandler(), context.getClass()]);
    if (!pages?.length) return true;
    const user = context.switchToHttp().getRequest().user;
    if (!user) return true;                        // เส้นทาง public (JwtAuthGuard ตัดสินแล้ว)
    if (user.role === 'ADMIN') return true;
    const access: string[] = Array.isArray(user.access) ? user.access : [];
    if (pages.some((p) => access.includes(p))) return true;
    throw new ForbiddenException('ไม่มีสิทธิ์หน้านี้ (ขอสิทธิ์จาก admin ที่ Central Monitor > User Management)');
  }
}
