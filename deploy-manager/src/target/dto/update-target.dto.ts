import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class UpdateTargetDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  host?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  port?: number;

  @IsOptional()
  @IsString()
  sshUsername?: string;

  @IsOptional()
  @IsString()
  composeFilePath?: string;
}
