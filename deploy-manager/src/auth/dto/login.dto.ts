import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

// บัญชีของ Central Monitor (username ไม่ใช่อีเมลก็ได้)
export class LoginDto {
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  username!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(200)
  password!: string;
}

export class SsoDto {
  @IsString()
  @MaxLength(2000)
  ticket!: string;
}

export class ViewDto {
  @IsString()
  @Matches(/^[a-z-]{1,40}$/)
  page!: string;
}
