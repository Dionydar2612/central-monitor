import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { SshKeyModule } from './ssh-key/ssh-key.module';
import { TargetModule } from './target/target.module';
import { TerminalModule } from './terminal/terminal.module';
import { ContainerModule } from './container/container.module';
import { ServiceConfigModule } from './service-config/service-config.module';
import { DockerImageModule } from './docker-image/docker-image.module';
import { BuildModule } from './build/build.module';
import { BuildProfileModule } from './build-profile/build-profile.module';
import { ComposeEditorModule } from './compose-editor/compose-editor.module';
import { LogViewerModule } from './log-viewer/log-viewer.module';
import { AuditModule } from './audit/audit.module';
import { JwtAuthGuard } from './auth/guards/jwt-auth.guard';
import { RolesGuard } from './auth/guards/roles.guard';
import { PageGuard } from './auth/guards/page.guard';
import { MachineGuard } from './auth/guards/machine.guard';
import { SystemBackupModule } from './system-backup/system-backup.module';
import { ServiceControlModule } from './service-control/service-control.module';
import { ScriptRunnerModule } from './script-runner/script-runner.module';

@Module({
  imports: [
    PrismaModule,
    AuthModule,
    SshKeyModule,
    TargetModule,
    TerminalModule,
    ContainerModule,
    ServiceConfigModule,
    DockerImageModule,
    BuildModule,
    BuildProfileModule,
    ComposeEditorModule,
    LogViewerModule,
    AuditModule,
    SystemBackupModule,
    ServiceControlModule,
    ScriptRunnerModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_GUARD, useClass: PageGuard },
    { provide: APP_GUARD, useClass: MachineGuard },
  ],
})
export class AppModule {}
