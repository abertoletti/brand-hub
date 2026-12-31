import {
  IsDefined,
  IsEmail,
  IsOptional,
  IsString,
  Matches,
} from 'class-validator';

export class ResendActivationDto {
  @IsString()
  @IsDefined()
  @IsEmail()
  email: string;

  // the language of the email
  @IsOptional()
  @Matches(/^[a-z_]{2,5}$/)
  language?: string;
}
