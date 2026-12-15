import { IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class CmTicketOnlyDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  cmTicket!: string;

  // Down ทั้งหมด: พิมพ์ชื่อเครื่องให้ตรงเพื่อยืนยัน
  @IsOptional()
  @IsString()
  confirmName?: string;
}
