import { IsIn, IsInt, IsOptional, IsString, MinLength } from 'class-validator';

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
}

// My SSH Keys: ใช้ key ของใครกับเครื่องนี้
export class KeyChoiceDto {
  @IsIn(['own', 'central', 'user'])
  source!: string;

  @IsOptional()
  @IsInt()
  userId?: number;
}
