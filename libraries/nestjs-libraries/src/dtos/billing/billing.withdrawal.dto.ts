import {
  IsDefined,
  IsEmail,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';

export class BillingWithdrawalDto {
  @IsDefined()
  @IsString()
  id: string;

  @IsDefined()
  @IsString()
  @MaxLength(200)
  name: string;

  // where the receipt goes
  @IsDefined()
  @IsEmail()
  email: string;

  @IsOptional()
  @Matches(/^[a-z_]{2,5}$/)
  language?: string;
}
