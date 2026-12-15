import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';

// error ทุกแบบตอบเป็น JSON ที่มีข้อความจริง (เดิม error ที่ไม่คาดคิด = "Internal server error" เปล่า)
//   HttpException: ตอบตามเดิม · อื่น ๆ: 500 + ข้อความของ error และเขียน stack ลง log ของ backend
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Error');

  catch(exception: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse();
    const req = host.switchToHttp().getRequest();
    if (exception instanceof HttpException) {
      const status = exception.getStatus();
      const body = exception.getResponse();
      if (status >= 500) this.logger.warn(`${req?.method} ${req?.url} -> ${status} ${exception.message}`);
      res.status(status).json(typeof body === 'string' ? { statusCode: status, message: body } : body);
      return;
    }
    const err = exception instanceof Error ? exception : new Error(String(exception));
    this.logger.error(`${req?.method} ${req?.url}: ${err.message}`, err.stack);
    res.status(HttpStatus.INTERNAL_SERVER_ERROR).json({
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      message: `ระบบผิดพลาด: ${err.message}`,
      error: 'Internal Server Error',
    });
  }
}
