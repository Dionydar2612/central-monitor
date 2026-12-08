import { Controller, Get, Header, Param, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { AnalyticsService } from './analytics.service';

// User Analytics: ทุก endpoint เฉพาะ ADMIN (ตรวจที่ backend ด้วย RolesGuard ไม่ใช่แค่ซ่อนเมนู)
@Roles('ADMIN')
@Controller('analytics')
export class AnalyticsController {
  constructor(private analytics: AnalyticsService) {}

  @Get('overview')
  overview(@Query('from') from?: string, @Query('to') to?: string) {
    return this.analytics.overview(from, to);
  }

  @Get('users')
  users(
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('search') search?: string,
    @Query('sort') sort?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.analytics.users({ from, to, search, sort, page, pageSize });
  }

  @Get('users/:key')
  user(@Param('key') key: string, @Query('from') from?: string, @Query('to') to?: string) {
    return this.analytics.userDetail(key, from, to);
  }

  @Get('users/:key/keywords')
  userKeywords(
    @Param('key') key: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.analytics.userKeywords(key, from, to, Number(page) || 1, Number(pageSize) || 50);
  }

  @Get('users/:key/history')
  userHistory(
    @Param('key') key: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
    @Query('kind') kind?: string,
  ) {
    return this.analytics.userHistory(key, Number(page) || 1, Number(pageSize) || 50, kind);
  }

  @Get('keywords/top')
  topKeywords(
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('category') category?: string,
    @Query('limit') limit?: string,
  ) {
    return this.analytics.topKeywords(from, to, category, Number(limit) || 20);
  }

  @Get('daily')
  daily(@Query('from') from?: string, @Query('to') to?: string) {
    return this.analytics.daily(from, to);
  }

  @Get('monthly')
  monthlyList() {
    return this.analytics.monthlyList();
  }

  @Get('monthly/:month')
  monthly(@Param('month') month: string, @Query('page') page?: string, @Query('pageSize') pageSize?: string) {
    return this.analytics.monthly(month, Number(page) || 1, Number(pageSize) || 50);
  }

  @Get('sync/status')
  syncStatus() {
    return this.analytics.syncStatus();
  }

  @Post('sync')
  sync(@CurrentUser() user: any) {
    return this.analytics.startManualSync(user.sub);
  }

  @Get('export/users')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async exportUsers(
    @CurrentUser() user: any,
    @Res({ passthrough: true }) res: Response,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    const f = await this.analytics.exportUsers(user.sub, from, to);
    res.setHeader('Content-Disposition', `attachment; filename="${f.filename}"`);
    return f.body;
  }

  @Get('export/monthly')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async exportMonthly(@CurrentUser() user: any, @Res({ passthrough: true }) res: Response, @Query('month') month: string) {
    const f = await this.analytics.exportMonthly(user.sub, month);
    res.setHeader('Content-Disposition', `attachment; filename="${f.filename}"`);
    return f.body;
  }
}
