import {
  IsDefined,
  IsEmail,
  IsOptional,
  IsString,
  Matches,
} from 'class-validator';

export class ForgotPasswordDto {
  @IsString()
  @IsDefined()
  @IsEmail()
  email: string;

  // the language of the email
  @IsOptional()
  @Matches(/^[a-z_]{2,5}$/)
  language?: string;
}
