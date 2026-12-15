import { IsBoolean, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';

const NO_NEWLINE = /^[^\r\n]*$/;
// absolute path ไม่มีขึ้นบรรทัดใหม่
const ABS_PATH = /^\/[^\r\n\0]*$/;

export class UpsertScriptDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  @Matches(NO_NEWLINE)
  label!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsString()
  @MaxLength(500)
  @Matches(ABS_PATH, { message: 'Script path ต้องเป็น absolute path (ขึ้นต้นด้วย /) บรรทัดเดียว' })
  scriptPath!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  @Matches(/^(\/[^\r\n\0]*)?$/, { message: 'Working directory ต้องเป็น absolute path' })
  workingDir?: string;

  @IsOptional()
  @IsBoolean()
  useSudo?: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(720)
  timeoutMin?: number;
}
