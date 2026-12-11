import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { CentralClientService } from './central-client.service';

@Global()
@Module({
  imports: [
    JwtModule.register({
      secret: process.env.SESSION_SECRET ?? 'dev-secret-change-me',
      signOptions: { expiresIn: '8h' },
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, CentralClientService],
  exports: [JwtModule, CentralClientService],
})
export class AuthModule {}
