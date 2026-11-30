import { IsString, MinLength } from 'class-validator';

export class UpsertBuildProfileDto {
  @IsString()
  @MinLength(1)
  label!: string;

  @IsString()
  @MinLength(1)
  scriptPath!: string;
}
