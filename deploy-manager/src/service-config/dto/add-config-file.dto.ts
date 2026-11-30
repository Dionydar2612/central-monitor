import { IsString, MinLength } from 'class-validator';

export class AddConfigFileDto {
  @IsString()
  @MinLength(1)
  label!: string;

  @IsString()
  @MinLength(1)
  filePath!: string;
}
