import { IsString, MinLength } from 'class-validator';

export class RestoreBackupDto {
  @IsString()
  @MinLength(1)
  backupPath!: string;

  @IsString()
  @MinLength(1)
  cmTicket!: string;
}
