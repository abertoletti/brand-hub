import { IsIn } from 'class-validator';
import { BillingConsentDto } from '@gitroom/nestjs-libraries/dtos/billing/billing.consent.dto';

export class BillingSubscribeDto extends BillingConsentDto {
  @IsIn(['MONTHLY', 'YEARLY'])
  period: 'MONTHLY' | 'YEARLY';

  @IsIn(['STANDARD', 'PRO', 'TEAM', 'ULTIMATE'])
  billing: 'STANDARD' | 'PRO' | 'TEAM' | 'ULTIMATE';
}
