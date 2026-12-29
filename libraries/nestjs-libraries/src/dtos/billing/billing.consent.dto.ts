import { IsIn, IsOptional, Matches } from 'class-validator';

export class BillingConsentDto {
  // the language of the emails about what is bought
  @IsOptional()
  @Matches(/^[a-z_]{2,5}$/)
  language?: string;

  // the customer asked to start the service before the 14 days to withdraw end
  @IsOptional()
  @IsIn(['yes'])
  startNow?: 'yes';
}
