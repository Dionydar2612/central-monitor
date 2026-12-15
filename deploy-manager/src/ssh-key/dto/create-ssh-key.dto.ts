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

  // user บนเครื่องปลายทางที่ key นี้ login (ต้องใส่) · A-Z a-z 0-9 . _ - @ ห้ามขึ้นต้นด้วย -
  @Matches(/^[A-Za-z0-9._@][A-Za-z0-9._@-]{0,63}\$?$/, { message: 'ต้องใส่ SSH user ของเครื่อง (A-Z a-z 0-9 . _ - @ ห้ามขึ้นต้นด้วย -)' })
  remoteUser!: string;
}
