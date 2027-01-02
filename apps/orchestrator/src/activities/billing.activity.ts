import { Injectable } from '@nestjs/common';
import { ActivityMethod } from '../temporal.worker';
import { PaymentService } from '@gitroom/nestjs-libraries/services/payment/payment.service';

@Injectable()
export class BillingActivity {
  constructor(private _paymentService: PaymentService) {}

  @ActivityMethod()
  async sendBillingNotices() {
    return this._paymentService.sendNotices();
  }
}
