import { HttpException, Injectable } from '@nestjs/common';
import { Organization } from '@prisma/client';
import { BillingSubscribeDto } from '@gitroom/nestjs-libraries/dtos/billing/billing.subscribe.dto';
import { BillingConsentDto } from '@gitroom/nestjs-libraries/dtos/billing/billing.consent.dto';
import { AdminApplyCouponDto } from '@gitroom/nestjs-libraries/dtos/billing/admin.apply.coupon.dto';

export type PaymentPlatform = 'web' | 'mobile';

// One row of the billing history, in a provider neutral shape
export interface PaymentInvoice {
  id: string;
  number: string | null;
  // pricing key and MONTHLY / YEARLY the invoice was for, when the provider knows it
  tier: string | null;
  period: string | null;
  description: string | null;
  // minor units (cents)
  amount: number;
  currency: string;
  // unix seconds
  created: number;
  periodEnd: number;
  status: 'paid' | 'pending' | 'failed' | 'void';
  downloadUrl: string | null;
  viewUrl: string | null;
}

export interface PaymentWithdrawal {
  id: string;
  // the plan, or the posts of a pack
  tier?: string;
  posts?: number;
  paid: number;
  refund: number;
  // the part of the refund that is on the account of the customer
  credit?: number;
  currency: string;
  boughtAt: number;
  // unix seconds, the last moment to withdraw
  until: number;
}

// Every billing use-case goes through this contract. Webhooks and `platform`
// are mandatory; everything else has a default that says "not supported on
// this platform" so a provider only implements what its platform offers
// (e.g. app stores have no hosted checkout / portal / coupons).
export abstract class PaymentProviderAbstract {
  // Where the subscription is bought / managed. An organization can only be
  // subscribed on one platform at a time, the other platform is blocked.
  abstract platform: PaymentPlatform;

  // Turn the raw webhook request into a trusted event (throw on bad signature / secret)
  abstract validateWebhook(
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>
  ): Promise<any> | any;

  // Apply a validated webhook event to our subscriptions
  abstract processWebhook(event: any): Promise<any>;

  protected notSupported(): never {
    throw new HttpException(
      `This action is not supported on ${this.platform}`,
      400
    );
  }

  // --- subscription lifecycle -------------------------------------------

  // Client initiated re-check of the organization subscription against the
  // provider (mobile app after purchase / restore)
  async syncSubscription(organizationId: string): Promise<{ active: boolean }> {
    return this.notSupported();
  }

  // Hosted checkout page
  async subscribe(
    organizationId: string,
    userId: string,
    body: BillingSubscribeDto
  ): Promise<any> {
    return this.notSupported();
  }

  // Embedded checkout (client secret rendered inside our page)
  async embedded(
    organizationId: string,
    userId: string,
    body: BillingSubscribeDto
  ): Promise<any> {
    return this.notSupported();
  }

  // Hosted checkout page of a pack of posts, paid once
  async buyPostsPack(
    organizationId: string,
    body: BillingConsentDto
  ): Promise<{ url: string | null }> {
    return this.notSupported();
  }

  // Price difference preview when switching plans
  async prorate(
    organizationId: string,
    body: BillingSubscribeDto
  ): Promise<any> {
    return this.notSupported();
  }

  // Set (cancel true) or remove (cancel false) cancel-at-period-end; toggles when cancel is not given
  async setToCancel(organizationId: string, cancel?: boolean): Promise<any> {
    return this.notSupported();
  }

  // Cancel everything right now (account deletion). Must not throw when the
  // provider has nothing to cancel server side.
  async cancelAllSubscriptions(organizationId: string): Promise<any> {
    return this.notSupported();
  }

  // Self-service portal (payment method / invoices)
  async portalLink(organizationId: string): Promise<{ url: string }> {
    return this.notSupported();
  }

  // Billing history (invoices) of the organization
  async getInvoices(organizationId: string): Promise<PaymentInvoice[]> {
    return this.notSupported();
  }

  // Unix seconds of the next charge (the trial end while trialing), null when unknown
  async getRenewalDate(
    organizationId: string
  ): Promise<{ renewsAt: number | null; trialing: boolean }> {
    return { renewsAt: null, trialing: false };
  }

  // Post-checkout poll: is this subscription id active for the org
  async checkSubscription(
    organizationId: string,
    subscriptionId: string
  ): Promise<any> {
    return this.notSupported();
  }

  // Available plans / prices
  async getPackages(): Promise<any> {
    return this.notSupported();
  }

  // --- trial & discounts --------------------------------------------------

  // A paid plan for a few days, without a card and without a charge at the end
  async startTrial(
    organizationId: string,
    userId: string,
    body: BillingSubscribeDto
  ): Promise<{ id: string }> {
    return this.notSupported();
  }

  // Pay the plan now. Returns a url when a card has to be added first.
  async finishTrial(
    organization: Organization,
    body: BillingConsentDto
  ): Promise<any> {
    return this.notSupported();
  }

  async checkDiscount(organization: Organization): Promise<boolean> {
    return false;
  }

  async applyDiscount(organization: Organization): Promise<any> {
    return this.notSupported();
  }

  async lifetimeDeal(organizationId: string, code: string): Promise<any> {
    return this.notSupported();
  }

  // --- admin --------------------------------------------------------------

  async getCharges(organizationId: string): Promise<any> {
    return this.notSupported();
  }

  async refundCharges(
    organizationId: string,
    chargeIds: string[]
  ): Promise<any> {
    return this.notSupported();
  }

  async cancelSubscription(organizationId: string): Promise<any> {
    return this.notSupported();
  }

  async getCouponInfo(organizationId: string): Promise<any> {
    return this.notSupported();
  }

  async applyCoupon(
    organizationId: string,
    body: AdminApplyCouponDto
  ): Promise<any> {
    return this.notSupported();
  }

  async cancelCoupon(organizationId: string): Promise<any> {
    return this.notSupported();
  }

  // What the customer can still withdraw from as a consumer
  async getWithdrawals(organizationId: string): Promise<PaymentWithdrawal[]> {
    return [];
  }

  // Ends the contract now and gives back what was not used
  async withdraw(
    organizationId: string,
    id: string
  ): Promise<PaymentWithdrawal & { refunded: number }> {
    return this.notSupported();
  }

  // Runs every day: tells customers what is about to renew or to end
  async sendNotices(): Promise<void> {}

  // After a login swap, keep the provider's customer email in sync (no-op by default)
  async syncCustomerEmailsAfterSwitch(
    accounts: { id: string; email: string }[]
  ): Promise<void> {}
}

export interface PaymentProviderParams {
  provider: string;
}

export function PaymentProvider(params: PaymentProviderParams) {
  return function (target: any) {
    Injectable()(target);

    const existingMetadata =
      Reflect.getMetadata('payment-provider', PaymentProviderAbstract) || [];

    existingMetadata.push({ target, provider: params.provider });

    Reflect.defineMetadata(
      'payment-provider',
      existingMetadata,
      PaymentProviderAbstract
    );
  };
}
