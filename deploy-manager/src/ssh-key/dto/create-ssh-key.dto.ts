import { IsIn, IsOptional, IsString, Matches, MinLength } from 'class-validator';

export class CreateSshKeyDto {
  @IsString()
  @MinLength(50)
  privateKey!: string;

  @IsOptional()
  @IsString()
  passphrase?: string;

  @IsOptional()
  @IsIn(['none', 'nopasswd', 'password'])
  sudoMode?: string;

  @IsOptional()
  @IsString()
  sudoPassword?: string;

  // user บนเครื่องปลายทางที่ key นี้ login (ต้องใส่)
  @Matches(/^[a-z_][a-z0-9_.-]{0,31}\$?$/i, { message: 'ต้องใส่ user บนเครื่อง (ชื่อแบบ Linux)' })
  remoteUser!: string;
}
