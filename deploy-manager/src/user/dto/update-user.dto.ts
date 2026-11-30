import { IsBoolean, IsEmail, IsIn, IsOptional, IsString } from 'class-validator';

export class UpdateUserDto {
  @IsOptional()
  @IsString()
  displayName?: string;

  @IsOptional()
  @IsIn(['ADMIN', 'STAFF'])
  role?: string;

  @IsOptional()
  @IsBoolean()
  localLoginEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  ms365LoginEnabled?: boolean;

  @IsOptional()
  @IsEmail()
  ms365LinkedEmail?: string | null;
}
