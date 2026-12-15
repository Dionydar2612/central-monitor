import 'dotenv/config';
import { existsSync } from 'fs';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';
import { AllExceptionsFilter } from './common/all-exceptions.filter';

// หน้าเว็บที่ build แล้ว (Dockerfile คัดลอกไว้ที่ /app/public) -> เสิร์ฟจาก container เดียวกับ API
const WEB_ROOT = process.env.WEB_ROOT ?? '/app/public';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  app.useGlobalFilters(new AllExceptionsFilter());
  app.enableCors({
    origin: process.env.FRONTEND_ORIGIN ?? 'http://localhost:5173',
    credentials: true,
  });
  // หน้าเว็บเรียก /api/... (เดิม nginx ตัด /api ออกก่อนส่งต่อ) -> ตัดที่นี่แทน
  app.use((req: { url: string }, _res: unknown, next: () => void) => {
    if (req.url === '/api' || req.url.startsWith('/api/')) req.url = req.url.slice(4) || '/';
    next();
  });
  if (existsSync(WEB_ROOT)) {
    app.useStaticAssets(WEB_ROOT, { index: 'index.html' });
  }
  const server = await app.listen(process.env.PORT ?? 3000);
  // build / compose ที่ใช้เวลานาน (เดิม nginx ให้รอได้ 900 วินาที)
  server.requestTimeout = 900_000;
  server.setTimeout(900_000);
}
bootstrap();
