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
import { AnalyticsModule } from './analytics/analytics.module';
import { JwtAuthGuard } from './auth/guards/jwt-auth.guard';
import { RolesGuard } from './auth/guards/roles.guard';
import { UserModule } from './user/user.module';
import { Ms365SettingsModule } from './ms365-settings/ms365-settings.module';
import { SystemBackupModule } from './system-backup/system-backup.module';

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
    AnalyticsModule,
    UserModule,
    Ms365SettingsModule,
    SystemBackupModule,],
  controllers: [AppController],
  providers: [
    AppService,
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {}
