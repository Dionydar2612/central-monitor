import { IsString, MinLength } from 'class-validator';

export class DeleteSystemBackupDto {
  @IsString()
  @MinLength(1)
  fileName!: string;
}
