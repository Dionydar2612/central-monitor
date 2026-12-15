import { IsBoolean, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';

const NO_NEWLINE = /^[^\r\n]*$/;

export class UpsertManagedServiceDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  @Matches(NO_NEWLINE)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  // คำสั่งคงที่ 1 บรรทัด · ว่าง = ไม่มีปุ่มนั้น
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  @Matches(NO_NEWLINE, { message: 'คำสั่งต้องอยู่บรรทัดเดียว' })
  startCommand?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  @Matches(NO_NEWLINE, { message: 'คำสั่งต้องอยู่บรรทัดเดียว' })
  stopCommand?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  @Matches(NO_NEWLINE, { message: 'คำสั่งต้องอยู่บรรทัดเดียว' })
  restartCommand?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  @Matches(NO_NEWLINE, { message: 'คำสั่งต้องอยู่บรรทัดเดียว' })
  statusCommand?: string;

  @IsOptional()
  @IsBoolean()
  useSudo?: boolean;

  @IsOptional()
  @IsInt()
  @Min(5)
  @Max(3600)
  timeoutSec?: number;
}

export class CmTicketDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  cmTicket!: string;
}
