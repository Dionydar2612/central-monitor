import { IsIn, IsOptional, IsString, Matches } from 'class-validator';

// แก้ SSH user / sudo ของเครื่องหนึ่งโดยไม่ต้องวาง key ใหม่
export class UpdateSshSettingsDto {
  @IsOptional()
  @Matches(/^[A-Za-z0-9._@][A-Za-z0-9._@-]{0,63}\$?$/, { message: 'SSH user ใช้ได้ A-Z a-z 0-9 . _ - @ ห้ามขึ้นต้นด้วย -' })
  remoteUser?: string;

  @IsOptional()
  @IsIn(['none', 'nopasswd', 'password'])
  sudoMode?: string;

  @IsOptional()
  @IsString()
  sudoPassword?: string;
}
