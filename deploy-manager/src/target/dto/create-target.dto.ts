import { IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export class CreateTargetDto {
  @IsString()
  name!: string;

  @IsString()
  host!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  port?: number;

  @IsString()
  sshUsername!: string;

  @IsOptional()
  @IsString()
  composeFilePath?: string;
}
