import { IsString, MinLength } from 'class-validator';

export class ServiceActionDto {
  @IsString()
  @MinLength(1)
  service!: string;

  @IsString()
  @MinLength(1)
  cmTicket!: string;
}
