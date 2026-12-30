import { ArgumentsHost, Catch, ExceptionFilter } from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';
import { Response } from 'express';
import Stripe from 'stripe';

// Without it the answer has the status Stripe gave to this server: a 401 about
// the API key signs the customer out.
@Catch(Stripe.errors.StripeError)
export class StripeExceptionFilter implements ExceptionFilter {
  catch(exception: Stripe.errors.StripeError, host: ArgumentsHost) {
    const response = host.switchToHttp().getResponse<Response>();
    // not an answer of Stripe: a webhook that is not signed with our key
    if (exception instanceof Stripe.errors.StripeSignatureVerificationError) {
      console.error('stripe_webhook_signature_invalid');
      return response.status(400).json({
        statusCode: 400,
        message: 'Invalid signature',
      });
    }

    Sentry.captureException(exception);
    console.error('stripe_request_failed', {
      type: exception.type,
      code: exception.code,
      param: exception.param,
      request_id: exception.requestId,
      stack: exception.stack,
    });
    return response.status(502).json({
      statusCode: 502,
      message: 'The payment service is not available',
    });
  }
}
