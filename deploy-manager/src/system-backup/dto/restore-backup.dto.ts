import { IsString, MinLength } from 'class-validator';

export class RestoreSystemBackupDto {
  @IsString()
  @MinLength(1)
  fileName!: string;

  @IsString()
  @MinLength(1)
  cmTicket!: string;
}
