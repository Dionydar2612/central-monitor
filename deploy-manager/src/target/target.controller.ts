import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { CreateTargetDto } from './dto/create-target.dto';
import { UpdateTargetDto } from './dto/update-target.dto';
import { TargetService } from './target.service';

@Controller('targets')
export class TargetController {
  constructor(private targetService: TargetService) {}

  @Get()
  findAll(@CurrentUser() user: any) {
    return this.targetService.findAll(user?.sub, user?.role === 'ADMIN' ? null : user?.machines);
  }

  // ที่อยู่ Central Monitor (ลิงก์ "เปิดใน Central")
  @Get('meta')
  meta() {
    return this.targetService.meta();
  }

  @Get('sync-status')
  syncStatus() {
    return this.targetService.syncStatus();
  }

  @Roles('ADMIN')
  @Post('sync')
  async sync() {
    await this.targetService.sync();
    return this.targetService.syncStatus();
  }

  // ตรวจเครื่อง (อ่านอย่างเดียว): SSH ได้ไหม · docker ใช้ได้ไหม · compose ที่รันอยู่ · log ของ Central ที่ยังไม่ได้เพิ่ม
  @Post(':id/check')
  check(@Param('id') id: string, @CurrentUser() user: any) {
    return this.targetService.check(Number(id), user.sub);
  }

  @Roles('ADMIN')
  @Post(':id/central-logs')
  addCentralLogs(@Param('id') id: string) {
    return this.targetService.addCentralLogFolders(Number(id));
  }

  @Roles('ADMIN')
  @Post()
  create(@CurrentUser() user: any, @Body() dto: CreateTargetDto) {
    return this.targetService.create(user.sub, dto);
  }

  @Roles('ADMIN')
  @Patch(':id')
  update(@CurrentUser() user: any, @Param('id') id: string, @Body() dto: UpdateTargetDto) {
    return this.targetService.update(user.sub, Number(id), dto);
  }

  @Roles('ADMIN')
  @Delete(':id')
  remove(@CurrentUser() user: any, @Param('id') id: string) {
    return this.targetService.remove(user.sub, Number(id));
  }
}
