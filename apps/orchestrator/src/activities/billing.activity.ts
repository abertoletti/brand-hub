import { Injectable } from '@nestjs/common';
import { Activity, ActivityMethod } from 'nestjs-temporal-core';
import { PaymentService } from '@gitroom/nestjs-libraries/services/payment/payment.service';

@Injectable()
@Activity()
export class BillingActivity {
  constructor(private _paymentService: PaymentService) {}

  @ActivityMethod()
  async sendBillingNotices() {
    return this._paymentService.sendNotices();
  }
}
