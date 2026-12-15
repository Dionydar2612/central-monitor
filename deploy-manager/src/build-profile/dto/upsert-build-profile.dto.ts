import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class UpsertBuildProfileDto {
  @IsString()
  @MinLength(1)
  @MaxLength(100)
  label!: string;

  // build (ค่าเริ่มต้น) | import
  @IsOptional()
  @IsIn(['build', 'import'])
  kind?: string;

  // build: path ของ build script
  @IsOptional()
  @IsString()
  @MaxLength(500)
  scriptPath?: string;

  // import: ชื่อ image ปลายทาง (ไม่มี tag)
  @IsOptional()
  @IsString()
  @MaxLength(200)
  imageName?: string;
}
