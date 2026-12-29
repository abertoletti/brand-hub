import {
  Controller,
  Post,
  RawBodyRequest,
  Req,
  Res,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { PaymentService } from '@gitroom/nestjs-libraries/services/payment/payment.service';

@ApiTags('Stripe')
@Controller('/stripe')
export class StripeController {
  constructor(private readonly _paymentService: PaymentService) {}

  @Post('/')
  async stripe(
    @Req() req: RawBodyRequest<Request>,
    @Res({ passthrough: true }) res: Response
  ) {
    const result = await this._paymentService.webhook(
      'stripe',
      req.rawBody,
      // @ts-ignore
      req.headers
    );
    // nothing throws, the status asks Stripe to send the event again later
    if (result?.ok === false) {
      res.status(503);
    }
    return result;
  }
}
