import { IsIn, IsInt, IsOptional, IsString, Matches, MinLength } from 'class-validator';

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

  // user บนเครื่องปลายทางที่ key นี้ login (ว่าง = ตามเครื่อง)
  @IsOptional()
  @Matches(/^$|^[a-z_][a-z0-9_.-]{0,31}\$?$/i)
  remoteUser?: string;
}

// My SSH Keys: ใช้ key ของใครกับเครื่องนี้
export class KeyChoiceDto {
  @IsIn(['own', 'central', 'user'])
  source!: string;

  @IsOptional()
  @IsInt()
  userId?: number;

  @IsOptional()
  @Matches(/^$|^[a-z_][a-z0-9_.-]{0,31}\$?$/i)
  remoteUser?: string;
}
