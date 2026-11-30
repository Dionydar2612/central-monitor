import { IsString, MinLength } from 'class-validator';

export class DeleteImageDto {
  @IsString()
  @MinLength(1)
  repository!: string;

  @IsString()
  @MinLength(1)
  tag!: string;

  @IsString()
  @MinLength(1)
  cmTicket!: string;
}
