import { IsString, MinLength } from 'class-validator';

export class BackupPathDto {
  @IsString()
  @MinLength(1)
  backupPath!: string;
}
