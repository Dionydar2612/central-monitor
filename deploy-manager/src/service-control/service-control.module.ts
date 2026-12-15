import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module';
import { RemoteCommandModule } from '../remote-command/remote-command.module';
import { ServiceControlController } from './service-control.controller';
import { ServiceControlService } from './service-control.service';

@Module({
  imports: [AuditModule, RemoteCommandModule],
  controllers: [ServiceControlController],
  providers: [ServiceControlService],
})
export class ServiceControlModule {}
