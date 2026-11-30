import { IsString, MinLength } from 'class-validator';

export class UpdateFileContentDto {
  @IsString()
  content!: string;

  @IsString()
  @MinLength(1)
  cmTicket!: string;
}
