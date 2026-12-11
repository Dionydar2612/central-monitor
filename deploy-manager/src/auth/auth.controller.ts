import { Body, Controller, Get, HttpCode, HttpStatus, Post, Req } from '@nestjs/common';
import { AuthService } from './auth.service';
import { LoginDto, SsoDto, ViewDto } from './dto/login.dto';
import { Public } from './decorators/public.decorator';
import { CurrentUser } from './decorators/current-user.decorator';

// login ด้วยบัญชี Central Monitor · SSO (ticket จาก Central /deploy/sso) · me = รีเฟรชสิทธิ์จาก central
@Controller('auth')
export class AuthController {
  constructor(private authService: AuthService) {}

  @Public()
  @Post('login')
  @HttpCode(HttpStatus.OK)
  login(@Body() dto: LoginDto, @Req() req: { headers: Record<string, string>; socket?: { remoteAddress?: string } }) {
    const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket?.remoteAddress || '';
    return this.authService.login(dto.username, dto.password, ip);
  }

  @Public()
  @Post('sso')
  @HttpCode(HttpStatus.OK)
  sso(@Body() dto: SsoDto) {
    return this.authService.sso(dto.ticket);
  }

  @Public()
  @Get('central')
  central() {
    return this.authService.centralUrl();
  }

  @Get('me')
  me(@CurrentUser() user: any) {
    return this.authService.refresh(user);
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  logout(@CurrentUser() user: any) {
    this.authService.logAccess(user, 'logout');
    return { ok: true };
  }

  @Post('view')
  @HttpCode(HttpStatus.OK)
  view(@CurrentUser() user: any, @Body() dto: ViewDto) {
    this.authService.logAccess(user, 'view', dto.page);
    return { ok: true };
  }
}
