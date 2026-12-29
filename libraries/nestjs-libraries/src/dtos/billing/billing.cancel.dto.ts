import { IsBoolean, IsOptional, Matches } from 'class-validator';

export class BillingCancelDto {
  @IsOptional()
  @IsBoolean()
  cancel?: boolean;

  @IsOptional()
  @Matches(/^[a-z_]{2,5}$/)
  language?: string;
}
