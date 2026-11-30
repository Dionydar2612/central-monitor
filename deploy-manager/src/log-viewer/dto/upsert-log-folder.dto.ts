import { IsOptional, IsString, MinLength } from 'class-validator';

export class UpsertLogFolderDto {
  @IsString()
  @MinLength(1)
  label!: string;

  @IsString()
  @MinLength(1)
  folderPath!: string;

  @IsOptional()
  @IsString()
  filenamePattern?: string;
}
