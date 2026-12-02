import { Body, Controller, Delete, Get, Param, Patch, Post } from '@nestjs/common';
import { Roles } from '../auth/decorators/roles.decorator';
import { CreateTargetDto } from './dto/create-target.dto';
import { UpdateTargetDto } from './dto/update-target.dto';
import { TargetService } from './target.service';

@Controller('targets')
export class TargetController {
  constructor(private targetService: TargetService) {}

  @Get()
  findAll() {
    return this.targetService.findAll();
  }

  @Roles('ADMIN')
  @Get('central')
  centralHosts() {
    return this.targetService.centralHosts();
  }

  @Roles('ADMIN')
  @Post()
  create(@Body() dto: CreateTargetDto) {
    return this.targetService.create(dto);
  }

  @Roles('ADMIN')
  @Patch(':id')
  update(@Param('id') id: string, @Body() dto: UpdateTargetDto) {
    return this.targetService.update(Number(id), dto);
  }

  @Roles('ADMIN')
  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.targetService.remove(Number(id));
  }
}
