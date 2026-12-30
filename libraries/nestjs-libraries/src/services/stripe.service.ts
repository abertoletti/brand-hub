import Stripe from 'stripe';
import { BadRequestException } from '@nestjs/common';
import { Organization, User } from '@prisma/client';
import { SubscriptionService } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { makeId } from '@gitroom/nestjs-libraries/services/make.is';
import { BillingSubscribeDto } from '@gitroom/nestjs-libraries/dtos/billing/billing.subscribe.dto';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import { BillingConsentDto } from '@gitroom/nestjs-libraries/dtos/billing/billing.consent.dto';
import { BillingEmailService } from '@gitroom/nestjs-libraries/services/payment/billing.email.service';
import { findLast, groupBy, orderBy, sortBy, sumBy } from 'lodash';
import dayjs from 'dayjs';
import {
  postsPack,
  pricing,
  trial,
} from '@gitroom/nestjs-libraries/database/prisma/subscriptions/pricing';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import { timer } from '@gitroom/helpers/utils/timer';
import { UsersService } from '@gitroom/nestjs-libraries/database/prisma/users/users.service';
import {
  PaymentInvoice,
  PaymentPlatform,
  PaymentProvider,
  PaymentProviderAbstract,
  PaymentWithdrawal,
} from '@gitroom/nestjs-libraries/services/payment/payment.provider.interface';

import { STRIPE_PROVIDER } from '@gitroom/nestjs-libraries/services/payment/payment.providers';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY || 'sk_nothing');

// Stripe needs an address, and some accounts have none. The placeholder
// stays on this installation's domain, so no receipt reaches somebody else.
const billingEmail = (email: string) =>
  email.indexOf('@') > -1
    ? email
    : `${email}@${new URL(process.env.FRONTEND_URL!).hostname}`;

@PaymentProvider({ provider: STRIPE_PROVIDER })
export class StripeService extends PaymentProviderAbstract {
  platform: PaymentPlatform = 'web';

  constructor(
    private _subscriptionService: SubscriptionService,
    private _organizationService: OrganizationService,
    private _userService: UsersService,
    private _billingEmailService: BillingEmailService
  ) {
    super();
  }
  validateRequest(rawBody: Buffer, signature: string, endpointSecret: string) {
    return stripe.webhooks.constructEvent(rawBody, signature, endpointSecret);
  }

  validateWebhook(
    rawBody: Buffer,
    headers: Record<string, string | string[] | undefined>
  ) {
    return this.validateRequest(
      rawBody,
      headers['stripe-signature'] as string,
      process.env.STRIPE_SIGNING_KEY
    );
  }

  async processWebhook(event: Stripe.Event) {
    // Maybe it comes from another stripe webhook
    if (
      // eslint-disable-next-line @typescript-eslint/ban-ts-comment
      // @ts-ignore
      event?.data?.object?.metadata?.service !== 'gitroom' &&
      event.type !== 'invoice.payment_succeeded'
    ) {
      return { ok: true };
    }

    switch (event.type) {
      case 'invoice.payment_succeeded':
        return this.paymentSucceeded(event);
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted':
        return this.subscriptionChanged(event);
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded':
        return this.postsPackPaid(event.data.object);
      default:
        return { ok: true };
    }
  }

  // These events arrive late, twice or in another order: they only say whose
  // subscription changed, and what is stored is what Stripe has now.
  // Never throws, it runs inside the subscription webhooks.
  private async subscriptionChanged(
    event:
      | Stripe.CustomerSubscriptionCreatedEvent
      | Stripe.CustomerSubscriptionUpdatedEvent
      | Stripe.CustomerSubscriptionDeletedEvent
  ) {
    const { id, status } = event.data.object;
    const customer = event.data.object.customer as string;
    if (event.type === 'customer.subscription.deleted') {
      // runs in the background so it can never fail or slow down the webhook
      this.keepCardOfUnpaidInvoices(id).catch((err) => {});
    }

    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await this.lockCustomer(customer, async () => {
          const current = await this.applyLiveSubscription(customer);
          // the first payment is still open, or was never made: nothing to
          // remove
          if (
            !current &&
            status !== 'incomplete' &&
            status !== 'incomplete_expired'
          ) {
            await this._subscriptionService.deleteSubscription(
              customer,
              STRIPE_PROVIDER
            );
          }
        });
        return { ok: true };
      } catch (err) {
        console.error(
          'stripe_subscription_event_failed',
          {
            stripe_event_type: event.type,
            stripe_event_id: event.id,
            stripe_subscription_id: id,
            stripe_customer_id: customer,
            attempt,
          },
          err
        );
        await timer(attempt * 1000);
      }
    }

    // Stripe sends the event again, and syncSubscription repairs the plan when
    // the customer opens the billing page
    return { ok: false };
  }

  // What Stripe has is read and stored by one request at a time, or a slower one
  // would store what was true before
  private async lockCustomer<T>(customer: string, func: () => Promise<T>) {
    const key = `stripe-customer:${customer}`;
    for (let i = 0; i < 6; i++) {
      if (await ioRedis.set(key, '1', 'EX', 30, 'NX')) {
        try {
          return await func();
        } finally {
          await ioRedis.del(key);
        }
      }
      await timer(500);
    }
    throw new Error('The customer is being updated by another request');
  }

  // Stores the subscription the customer has on Stripe and returns it. A
  // customer has one: a paid plan wins over a trial, then the oldest is kept.
  private async applyLiveSubscription(customer: string) {
    const order = ['active', 'past_due', 'trialing', 'unpaid', 'paused'];
    const [current, ...others] = sortBy(
      (await this.getLiveSubscriptions(customer)).filter(
        (f) => f.metadata?.service === 'gitroom' && order.indexOf(f.status) > -1
      ),
      [(f) => order.indexOf(f.status), 'created', 'id']
    );
    if (
      !current ||
      current.status === 'unpaid' ||
      current.status === 'paused'
    ) {
      return undefined;
    }

    for (const other of others) {
      try {
        // the days already paid stay on the account of the customer
        const { latest_invoice } = await stripe.subscriptions.cancel(
          other.id,
          other.status === 'active'
            ? { prorate: true, invoice_now: true, expand: ['latest_invoice'] }
            : { expand: ['latest_invoice'] }
        );
        // Stripe would leave the credit in a draft for an hour, and a customer
        // who withdraws before would not get it back
        const invoice = latest_invoice as Stripe.Invoice | null;
        if (invoice?.status === 'draft') {
          await stripe.invoices.finalizeInvoice(invoice.id);
        }
        console.log('stripe_duplicate_subscription_cancelled', {
          stripe_subscription_id: other.id,
          stripe_kept_id: current.id,
          stripe_customer_id: customer,
        });
      } catch (err) {
        console.error(
          'stripe_duplicate_subscription_cancel_failed',
          { stripe_subscription_id: other.id, stripe_customer_id: customer },
          err
        );
      }
    }

    const { uniqueId, billing, period } = current.metadata as {
      billing: 'STANDARD' | 'PRO';
      period: 'MONTHLY' | 'YEARLY';
      uniqueId: string;
    };
    if (!pricing[billing] || !period) {
      console.error('stripe_subscription_metadata_missing', {
        stripe_subscription_id: current.id,
        stripe_customer_id: customer,
      });
      return current;
    }

    await this._subscriptionService.createOrUpdateSubscription(
      STRIPE_PROVIDER,
      current.status !== 'active',
      uniqueId,
      customer,
      pricing[billing].channel!,
      billing,
      period,
      current.cancel_at
    );
    await this.confirmPlan(current, customer);
    return current;
  }

  // Null without the metadata of a plan
  private planOf(subscription: Stripe.Subscription) {
    const { billing, period } = subscription.metadata as {
      billing: 'STANDARD' | 'PRO';
      period: 'MONTHLY' | 'YEARLY';
    };
    const [item] = subscription.items.data;
    if (!pricing[billing] || !period || !item) {
      return null;
    }

    const date =
      subscription.status === 'trialing'
        ? subscription.trial_end
        : item.current_period_end;
    return {
      name: pricing[billing].name,
      price: (item.price?.unit_amount || 0) / 100,
      period,
      date: new Date((date || 0) * 1000),
    };
  }

  // The contract in writing, once for every plan the customer starts to pay.
  // Never throws, it runs inside the subscription webhooks.
  private async confirmPlan(
    subscription: Stripe.Subscription,
    customer: string
  ) {
    const { billing, period, confirmed, language, startNow } =
      subscription.metadata;
    const id = `${billing}_${period}`;
    const key = `billing-confirmed:${subscription.id}:${id}`;
    try {
      const plan = this.planOf(subscription);
      if (
        subscription.status !== 'active' ||
        confirmed === id ||
        !plan ||
        // two webhooks of the same payment arrive together
        !(await ioRedis.set(key, '1', 'EX', 3600, 'NX'))
      ) {
        return;
      }

      const org = await this._organizationService.getOrgByCustomerId(customer);
      if (!org) {
        return;
      }

      await stripe.subscriptions.update(subscription.id, {
        metadata: {
          confirmed: id,
          // it already says when a monthly plan renews
          ...(period === 'MONTHLY'
            ? { noticed: String(plan.date.getTime() / 1000) }
            : {}),
        },
      });
      await this._billingEmailService.confirmed(
        org.id,
        language,
        plan,
        startNow === 'yes'
      );
    } catch (err) {
      console.error(
        'stripe_confirm_plan_failed',
        { stripe_subscription_id: subscription.id },
        err
      );
      await ioRedis.del(key).catch((err) => {});
    }
  }

  // A plan that renews is announced 30 days before, a trial 3 days before its
  // end. A plan paid while the webhooks were down is stored as well.
  override async sendNotices() {
    if (!process.env.STRIPE_PUBLISHABLE_KEY) {
      return;
    }

    for (const status of ['trialing', 'active'] as const) {
      for await (const subscription of stripe.subscriptions.list({
        status,
        limit: 100,
      })) {
        try {
          await this.sendNotice(subscription);
        } catch (err) {
          console.error(
            'stripe_notice_failed',
            { stripe_subscription_id: subscription.id },
            err
          );
        }
      }
    }
  }

  private async sendNotice(subscription: Stripe.Subscription) {
    const plan = this.planOf(subscription);
    if (subscription.metadata?.service !== 'gitroom' || !plan) {
      return;
    }

    const customer = subscription.customer as string;
    const org = await this._organizationService.getOrgByCustomerId(customer);
    if (!org || org.deletedAt) {
      return;
    }

    if (
      !(await this._subscriptionService.getSubscriptionByOrganizationId(org.id))
    ) {
      await this.lockCustomer(customer, () =>
        this.applyLiveSubscription(customer)
      );
      return;
    }

    const trialing = subscription.status === 'trialing';
    const noticed = String(plan.date.getTime() / 1000);
    if (
      subscription.metadata.noticed === noticed ||
      (!trialing && subscription.cancel_at) ||
      dayjs(plan.date).diff(dayjs(), 'day', true) > (trialing ? 3 : 30)
    ) {
      return;
    }

    await stripe.subscriptions.update(subscription.id, {
      metadata: { noticed },
    });
    const { language } = subscription.metadata;
    await (trialing
      ? this._billingEmailService.trialEnding(org.id, language, plan)
      : this._billingEmailService.renewal(org.id, language, plan));
  }

  // Gives the customer what was paid, also when a webhook was lost. It never
  // removes a plan: that is only up to the webhooks.
  override async syncSubscription(organizationId: string) {
    const customer = process.env.STRIPE_PUBLISHABLE_KEY
      ? await this.getCustomerByOrganizationId(organizationId)
      : '';
    if (!customer?.startsWith('cus_')) {
      return { active: false };
    }

    const current = await this.lockCustomer(customer, () =>
      this.applyLiveSubscription(customer)
    );
    const sessions = await stripe.checkout.sessions.list({
      customer,
      status: 'complete',
      limit: 100,
    });
    for (const session of sessions.data) {
      await this.postsPackPaid(session);
    }

    return { active: !!current };
  }

  // Never throws, it is used by code that runs inside Stripe webhooks.
  private async getInvoicePaymentIntents(invoiceId: string) {
    try {
      const invoice = await stripe.invoices.retrieve(invoiceId, {
        expand: ['payments.data.payment.payment_intent'],
      });
      return (invoice.payments?.data || [])
        .map((p) => p.payment.payment_intent)
        .filter(
          (p): p is Stripe.PaymentIntent => typeof p === 'object' && !!p
        );
    } catch (err) {
      console.error(
        'stripe_invoice_payment_intents_failed',
        { stripe_invoice_id: invoiceId },
        err
      );
      return [];
    }
  }

  // Stripe's hosted invoice page keeps the paying card only when the customer
  // has no default card, the flag makes it keep the card in every case.
  // Never throws, a failure on one invoice does not stop the others.
  private async keepCardOfUnpaidInvoices(subscriptionId: string) {
    try {
      const invoices = await stripe.invoices.list({
        subscription: subscriptionId,
        limit: 100,
      });
      for (const invoice of invoices.data) {
        if (invoice.status !== 'open' && invoice.status !== 'uncollectible') {
          continue;
        }

        const paymentIntents = await this.getInvoicePaymentIntents(invoice.id);
        for (const paymentIntent of paymentIntents) {
          // the only statuses Stripe lets the flag be set on
          if (
            paymentIntent.setup_future_usage ||
            ![
              'requires_payment_method',
              'requires_confirmation',
              'requires_action',
            ].includes(paymentIntent.status)
          ) {
            continue;
          }

          try {
            await stripe.paymentIntents.update(paymentIntent.id, {
              setup_future_usage: 'off_session',
            });
          } catch (err) {
            console.error(
              'stripe_keep_card_of_unpaid_invoices_failed',
              {
                stripe_subscription_id: subscriptionId,
                stripe_invoice_id: invoice.id,
              },
              err
            );
          }
        }
      }
    } catch (err) {
      console.error(
        'stripe_keep_card_of_unpaid_invoices_failed',
        { stripe_subscription_id: subscriptionId },
        err
      );
    }
  }

  // After a login swap, move each Stripe customer's email to the login that
  // now owns it. Owner-only so a member's switch can't rewrite a shared org's
  // billing email, deduped per customer, and skipping admin-granted
  // subscriptions (their paymentId is a user id, not a `cus_...` customer).
  async syncCustomerEmailsAfterSwitch(
    accounts: { id: string; email: string }[]
  ) {
    if (!process.env.STRIPE_PUBLISHABLE_KEY) {
      return;
    }
    const emailByCustomer = new Map<string, string>();
    for (const account of accounts) {
      const organizations = await this._organizationService.getOrgsByUserId(
        account.id
      );
      for (const org of organizations) {
        if (
          org.users?.[0]?.role === 'SUPERADMIN' &&
          org.paymentId?.startsWith('cus_') &&
          !emailByCustomer.has(org.paymentId)
        ) {
          emailByCustomer.set(org.paymentId, account.email);
        }
      }
    }
    await Promise.all(
      [...emailByCustomer].map(([customerId, email]) =>
        stripe.customers
          .update(customerId, {
            email: billingEmail(email),
          })
          .catch(() => {})
      )
    );
  }

  async createOrGetCustomer(organization: Organization) {
    if (organization.paymentId) {
      return organization.paymentId;
    }

    // two purchases opened together get the same customer: a second one would
    // pay for a plan that no workspace has
    return this.lockCustomer(organization.id, async () => {
      const current = await this.getCustomerByOrganizationId(organization.id);
      if (current) {
        return current;
      }

      const users = await this._organizationService.getTeam(organization.id);
      const customer = await stripe.customers.create({
        email: billingEmail(users.users[0].user.email),
        name: organization.name,
      });
      await this._subscriptionService.updateCustomerId(
        organization.id,
        customer.id
      );
      return customer.id;
    });
  }

  async getPackages() {
    const products = await stripe.prices.list({
      active: true,
      expand: ['data.tiers', 'data.product'],
      lookup_keys: [
        'standard_monthly',
        'standard_yearly',
        'pro_monthly',
        'pro_yearly',
      ],
    });

    const productsList = groupBy(
      products.data.map((p) => ({
        name: (p.product as Stripe.Product)?.name,
        recurring: p?.recurring?.interval!,
        price: p?.tiers?.[0]?.unit_amount! / 100,
      })),
      'recurring'
    );

    return { ...productsList };
  }

  // Prices are in EUR and include the VAT
  private async findOrCreatePrice(body: BillingSubscribeDto) {
    const { name, month_price, year_price } = pricing[body.billing];
    const productName = `Brand Folio ${name}`;
    const interval = body.period === 'MONTHLY' ? 'month' : 'year';
    const unit_amount =
      (body.period === 'MONTHLY' ? month_price : year_price) * 100;

    const allProducts = await stripe.products.list({
      active: true,
      limit: 100,
    });

    const findProduct =
      allProducts.data.find((product) => product.name === productName) ||
      (await stripe.products.create({
        active: true,
        name: productName,
      }));

    const pricesList = await stripe.prices.list({
      active: true,
      product: findProduct.id,
      limit: 100,
    });

    return (
      pricesList.data.find(
        (p) =>
          p.recurring?.interval === interval &&
          p.currency === 'eur' &&
          p.tax_behavior === 'inclusive' &&
          p.unit_amount === unit_amount
      ) ||
      (await stripe.prices.create({
        active: true,
        product: findProduct.id,
        currency: 'eur',
        tax_behavior: 'inclusive',
        nickname: body.billing + ' ' + body.period,
        unit_amount,
        recurring: {
          interval,
        },
      }))
    );
  }

  async prorate(organizationId: string, body: BillingSubscribeDto) {
    const org = await this._organizationService.getOrgById(organizationId);
    const customer = await this.createOrGetCustomer(org!);
    const findPrice = await this.findOrCreatePrice(body);

    const currentUserSubscription = {
      data: (
        await stripe.subscriptions.list({
          customer,
          status: 'all',
        })
      ).data.filter((f) => f.status === 'active' || f.status === 'trialing'),
    };

    try {
      const price = await stripe.invoices.createPreview({
        customer,
        subscription: currentUserSubscription?.data?.[0]?.id,
        subscription_details: {
          proration_behavior: 'always_invoice',
          items: [
            {
              id: currentUserSubscription?.data?.[0]?.items?.data?.[0]?.id,
              price: findPrice?.id!,
              quantity: 1,
            },
          ],
        },
      });

      return {
        price: price?.amount_due ? price?.amount_due / 100 : 0,
      };
    } catch (err) {
      console.error('Error calculating proration:', err);
      return { price: 0 };
    }
  }

  async getCustomerSubscriptions(organizationId: string) {
    const org = (await this._organizationService.getOrgById(organizationId))!;
    const customer = org.paymentId;
    return stripe.subscriptions.list({
      customer: customer!,
      status: 'all',
    });
  }

  private async getLiveSubscriptions(customer?: string | null) {
    if (!customer || !customer.startsWith('cus_')) {
      return [];
    }

    return (
      await stripe.subscriptions.list({
        customer,
        status: 'all',
        limit: 100,
        expand: ['data.latest_invoice'],
      })
    ).data.filter(
      (f) =>
        f.status !== 'canceled' &&
        f.status !== 'incomplete' &&
        f.status !== 'incomplete_expired'
    );
  }

  async setToCancel(organizationId: string, cancel?: boolean) {
    const id = makeId(10);
    const org = await this._organizationService.getOrgById(organizationId);
    const customer = await this.createOrGetCustomer(org!);
    const subscriptions = await this.getLiveSubscriptions(customer);

    const sub = subscriptions[0];

    if (!sub) {
      throw new BadRequestException('No active subscription found');
    }

    // If the user is toggling back (un-cancelling), just remove the cancel
    if (sub.cancel_at_period_end) {
      if (cancel) {
        return {
          id,
          cancel_at: sub.cancel_at ? new Date(sub.cancel_at * 1000) : undefined,
          unchanged: true,
        };
      }
      let cancel_at: number | null = null;
      for (const s of subscriptions) {
        const updated = await stripe.subscriptions.update(s.id, {
          cancel_at_period_end: false,
          metadata: { service: 'gitroom', id },
        });
        cancel_at = cancel_at || updated.cancel_at;
      }
      await this._subscriptionService.updateCancelAt(organizationId, cancel_at);

      return {
        id,
        cancel_at: cancel_at ? new Date(cancel_at * 1000) : undefined,
      };
    }

    if (cancel === false) {
      return { id, cancel_at: undefined, unchanged: true };
    }

    // Check if the latest invoice has a failed payment
    const latestInvoice = sub.latest_invoice as Stripe.Invoice | null;
    const hasFailedPayment =
      sub.status === 'past_due' ||
      latestInvoice?.status === 'open' ||
      latestInvoice?.status === 'uncollectible';

    if (hasFailedPayment) {
      // Payment already failed — cancel immediately and delete subscription
      const unused = this.getUnusedAmount(await this.getPaidInvoices(sub.id));
      for (const s of subscriptions) {
        await stripe.subscriptions.cancel(s.id);
      }
      await this.voidUnpaidInvoices(customer);
      await this._subscriptionService.deleteSubscription(
        customer,
        STRIPE_PROVIDER
      );
      // it was an upgrade that failed: the plan before it was paid
      if (unused >= 1) {
        await this._billingEmailService.refundByHand(
          organizationId,
          customer,
          Math.ceil(unused) / 100
        );
      }

      return {
        id,
        cancel_at: new Date(),
      };
    }

    // Payment succeeded — cancel at end of billing period
    let cancel_at: number | null = null;
    for (const s of subscriptions) {
      const updated = await stripe.subscriptions.update(s.id, {
        cancel_at_period_end: true,
        metadata: { service: 'gitroom', id },
      });
      if (updated.cancel_at && (!cancel_at || updated.cancel_at < cancel_at)) {
        cancel_at = updated.cancel_at;
      }
    }
    await this._subscriptionService.updateCancelAt(organizationId, cancel_at);

    return {
      id,
      cancel_at: cancel_at ? new Date(cancel_at * 1000) : undefined,
    };
  }

  async cancelAllSubscriptions(organizationId: string) {
    if (!process.env.STRIPE_PUBLISHABLE_KEY) {
      return;
    }
    // getOrgById must not filter deletedAt, this can run for an organization
    // that was already soft deleted by an account deletion
    const org = await this._organizationService.getOrgById(organizationId);
    if (!org?.paymentId) {
      return;
    }

    const subscriptions = await stripe.subscriptions.list({
      customer: org.paymentId,
      status: 'all',
      limit: 100,
    });

    for (const subscription of subscriptions.data.filter(
      (f) => f.status !== 'canceled'
    )) {
      await stripe.subscriptions.cancel(subscription.id);
    }
    await this.voidUnpaidInvoices(org.paymentId);

    await this._subscriptionService.deleteSubscription(
      org.paymentId,
      STRIPE_PROVIDER
    );
  }

  async getCustomerByOrganizationId(organizationId: string) {
    const org = (await this._organizationService.getOrgById(organizationId))!;
    return org.paymentId;
  }

  async createBillingPortalLink(customer: string) {
    return stripe.billingPortal.sessions.create({
      customer,
      return_url: process.env['FRONTEND_URL'] + '/billing',
    });
  }

  /**
   * Find an active promotion code with autoapply: true metadata
   * Only returns codes that are active and not expired
   * Returns the promotion code string (not the ID) for frontend auto-apply
   */
  private async findAutoApplyPromotionCode(): Promise<string | null> {
    try {
      const promotionCodes = await stripe.promotionCodes.list({
        active: true,
        limit: 100,
      });

      const now = Math.floor(Date.now() / 1000);

      for (const promoCode of promotionCodes.data) {
        const coupon =
          typeof promoCode.promotion.coupon === 'string'
            ? null
            : promoCode.promotion.coupon;

        // Check if it has autoapply metadata set to true (check both promo and coupon metadata)
        const autoApply = Object.assign(
          {},
          promoCode.metadata,
          coupon?.metadata
        )?.autoapply;
        if (autoApply !== 'true') continue;

        // Check if the promotion code has expired
        if (promoCode.expires_at && promoCode.expires_at < now) continue;

        // Check if the coupon has expired (redeem_by)
        if (coupon?.redeem_by && coupon.redeem_by < now) continue;

        // Check if max redemptions reached
        if (
          promoCode.max_redemptions &&
          promoCode.times_redeemed >= promoCode.max_redemptions
        )
          continue;

        // Found a valid auto-apply promotion code - return the code string for frontend
        return promoCode.code;
      }

      return null;
    } catch (err) {
      console.error('Error finding auto-apply promotion code:', err);
      return null;
    }
  }

  private async createEmbeddedCheckout(
    uniqueId: string,
    customer: string,
    body: BillingSubscribeDto,
    price: string,
    userId: string
  ) {
    const user = await this._userService.getUserById(userId);

    try {
      await stripe.customers.update(customer, {
        email: billingEmail(user.email),
      });
    } catch (err) {}

    // Check for auto-apply promotion code (only for monthly plans)
    let autoApplyPromoCode: string | null = null;
    if (body.period === 'MONTHLY') {
      autoApplyPromoCode = await this.findAutoApplyPromotionCode();
    }

    const { client_secret } = await stripe.checkout.sessions.create({
      ui_mode: 'custom',
      customer,
      return_url:
        process.env['FRONTEND_URL'] + `/connect?check=${uniqueId}`,
      mode: 'subscription',
      subscription_data: {
        metadata: {
          service: 'gitroom',
          ...body,
          userId,
          uniqueId,
        },
      },
      allow_promotion_codes: body.period === 'MONTHLY',
      line_items: [
        {
          price,
          quantity: 1,
        },
      ],
    });

    // Return auto-apply promo code for frontend to apply
    return {
      client_secret,
      ...(autoApplyPromoCode ? { auto_apply_coupon: autoApplyPromoCode } : {}),
    };
  }

  private async createCheckoutSession(
    uniqueId: string,
    customer: string,
    body: BillingSubscribeDto,
    price: string,
    userId: string
  ) {
    const { url } = await stripe.checkout.sessions.create({
      customer,
      cancel_url: process.env['FRONTEND_URL'] + `/billing?cancel=true`,
      success_url:
        process.env['FRONTEND_URL'] + `/connect?check=${uniqueId}`,
      mode: 'subscription',
      subscription_data: {
        metadata: {
          service: 'gitroom',
          ...body,
          userId,
          uniqueId,
        },
      },
      allow_promotion_codes: body.period === 'MONTHLY',
      line_items: [
        {
          price,
          quantity: 1,
        },
      ],
    });

    return { url };
  }

  async buyPostsPack(
    organizationId: string,
    { language, startNow }: BillingConsentDto
  ) {
    const org = await this._organizationService.getOrgById(organizationId);
    const { url } = await stripe.checkout.sessions.create({
      customer: await this.createOrGetCustomer(org!),
      cancel_url: process.env['FRONTEND_URL'] + `/billing?cancel=true`,
      success_url: process.env['FRONTEND_URL'] + `/billing?pack=true`,
      mode: 'payment',
      metadata: {
        service: 'gitroom',
        organizationId,
        posts: String(postsPack.posts),
        language,
        startNow,
      },
      invoice_creation: { enabled: true },
      line_items: [
        {
          price_data: {
            currency: 'eur',
            unit_amount: postsPack.price * 100,
            tax_behavior: 'inclusive',
            product_data: {
              name: `Brand Folio ${postsPack.posts} posts on X`,
            },
          },
          quantity: 1,
        },
      ],
    });

    return { url };
  }

  // Some payment methods confirm later: only a paid checkout adds the posts.
  // Never throws, it runs inside the checkout webhooks.
  private async postsPackPaid(session: Stripe.Checkout.Session) {
    const { organizationId, posts, language, startNow } =
      session.metadata || {};
    if (
      session.mode === 'payment' &&
      session.payment_status === 'paid' &&
      organizationId &&
      Number(posts) > 0 &&
      (await this._subscriptionService.addPostsPack(
        session.id,
        organizationId,
        Number(posts)
      ))
    ) {
      await this._billingEmailService.packBought(
        organizationId,
        language,
        Number(posts),
        (session.amount_total || 0) / 100,
        startNow === 'yes'
      );
    }

    return { ok: true };
  }

  async portalLink(organizationId: string) {
    const customer = await this.getCustomerByOrganizationId(organizationId);
    return this.createBillingPortalLink(customer);
  }

  async getRenewalDate(organizationId: string) {
    const customer = await this.getCustomerByOrganizationId(organizationId);
    const [sub] = await this.getLiveSubscriptions(customer);
    const trialing = sub?.status === 'trialing';
    return {
      renewsAt:
        (trialing ? sub.trial_end : sub?.items.data[0]?.current_period_end) ||
        null,
      trialing,
    };
  }

  async getInvoices(organizationId: string): Promise<PaymentInvoice[]> {
    const customer = await this.getCustomerByOrganizationId(organizationId);
    if (!customer || !customer.startsWith('cus_')) {
      return [];
    }

    const invoices = await stripe.invoices.list({
      customer,
      limit: 100,
    });

    return invoices.data
      .filter((invoice) => invoice.status !== 'draft')
      .map((invoice) => {
        // snapshot of the subscription metadata ({ billing, period }) when the invoice was finalized
        const metadata = invoice.parent?.subscription_details?.metadata;
        return {
          id: invoice.id,
          number: invoice.number,
          tier: metadata?.billing || null,
          period: metadata?.period || null,
          description: invoice.lines.data[0]?.description || null,
          amount: invoice.total,
          currency: invoice.currency,
          created: invoice.created,
          periodEnd: Math.max(
            invoice.period_end,
            ...invoice.lines.data.map((line) => line.period.end)
          ),
          // an open invoice that was already attempted is a failed charge waiting for a retry
          status:
            invoice.status === 'paid'
              ? 'paid'
              : invoice.status === 'void'
              ? 'void'
              : invoice.status === 'uncollectible' || invoice.attempted
              ? 'failed'
              : 'pending',
          downloadUrl: invoice.invoice_pdf || null,
          viewUrl: invoice.hosted_invoice_url || null,
        };
      });
  }

  // A paid plan for a few days: no card is asked, and it ends without charging
  // unless the customer decides to pay (finishTrial)
  async startTrial(
    organizationId: string,
    userId: string,
    body: BillingSubscribeDto
  ) {
    const uniqueId = makeId(10);
    const org = await this._organizationService.getOrgById(organizationId);
    const customer = await this.createOrGetCustomer(org!);
    const [current] = await this.getLiveSubscriptions(customer);
    if (current ? current.status !== 'trialing' : !org!.allowTrial) {
      throw new BadRequestException('The trial was already used');
    }
    const findPrice = await this.findOrCreatePrice(body);

    // another plan can be tried in the days that are left
    if (current) {
      await stripe.subscriptions.update(current.id, {
        cancel_at_period_end: true,
        trial_end: current.trial_end!,
        proration_behavior: 'none',
        metadata: {
          service: 'gitroom',
          ...body,
          userId,
        },
        items: [
          {
            id: current.items.data[0].id,
            price: findPrice!.id,
            quantity: 1,
          },
        ],
      });

      return { id: current.metadata.uniqueId };
    }

    await stripe.subscriptions.create({
      customer,
      items: [{ price: findPrice!.id, quantity: 1 }],
      trial_period_days: trial.days,
      cancel_at_period_end: true,
      trial_settings: {
        end_behavior: { missing_payment_method: 'cancel' },
      },
      metadata: {
        service: 'gitroom',
        ...body,
        userId,
        uniqueId,
      },
    });

    return { id: uniqueId };
  }

  // Asks for a card and comes back to finish the trial. Without a card the
  // customer goes back to the billing page and the trial goes on.
  private async addTrialCard(customer: string) {
    const billing = process.env['FRONTEND_URL'] + '/billing';
    const { url } = await stripe.billingPortal.sessions.create({
      customer,
      return_url: billing,
      flow_data: {
        type: 'payment_method_update',
        after_completion: {
          type: 'redirect',
          redirect: { return_url: billing + '?finishTrial=card' },
        },
      },
    });
    return { requiresAction: false, url };
  }

  async finishTrial(
    organization: Organization,
    { language, startNow }: BillingConsentDto
  ) {
    const list = (
      await stripe.subscriptions.list({
        customer: organization.paymentId,
      })
    ).data;

    const trialing = list.find((f) => f.status === 'trialing');
    // back from adding a card the consent is the one given before: opening the
    // link alone never charges
    if (
      startNow !== 'yes' &&
      (trialing || list[0])?.metadata.startNow !== 'yes'
    ) {
      throw new BadRequestException('The payment was not confirmed');
    }
    if (!trialing) {
      const subscription = await stripe.subscriptions.retrieve(list[0].id, {
        expand: ['latest_invoice'],
      });
      const invoice = subscription.latest_invoice as Stripe.Invoice | null;
      if (invoice?.status === 'open' && invoice.id) {
        await stripe.invoices.pay(invoice.id).catch(() => {});
      }
      return this.getRequiredActionFromSubscription(list[0].id);
    }

    const customer = (await stripe.customers.retrieve(
      organization.paymentId!
    )) as Stripe.Customer;
    if (
      !trialing.default_payment_method &&
      !customer.invoice_settings?.default_payment_method
    ) {
      await stripe.subscriptions.update(trialing.id, {
        metadata: { language, startNow },
      });
      return this.addTrialCard(customer.id);
    }

    await stripe.subscriptions.update(trialing.id, {
      metadata: { language, startNow },
      cancel_at_period_end: false,
      trial_end: 'now',
    });

    return this.getRequiredActionFromSubscription(trialing.id);
  }

  private async getRequiredActionFromSubscription(subscriptionId: string) {
    const subscription = await stripe.subscriptions.retrieve(subscriptionId, {
      expand: ['latest_invoice'],
    });

    const latestInvoice = subscription.latest_invoice as Stripe.Invoice | null;
    const invoice = latestInvoice?.id
      ? await stripe.invoices.retrieve(latestInvoice.id, {
          expand: ['payments.data.payment.payment_intent'],
        })
      : null;
    const paymentIntent = invoice?.payments?.data
      .map((p) => p.payment.payment_intent)
      .find((p): p is Stripe.PaymentIntent => typeof p === 'object' && !!p);

    if (
      invoice?.status === 'open' &&
      paymentIntent &&
      (paymentIntent.status === 'requires_action' ||
        paymentIntent.status === 'requires_confirmation')
    ) {
      return {
        requiresAction: true,
        // Returning the client_secret to the paying customer's browser is Stripe's
        // intended flow: https://docs.stripe.com/api/payment_intents/object#payment_intent_object-client_secret
        clientSecret: paymentIntent.client_secret,
      };
    }

    // The update itself succeeds on a declined card, the subscription just
    // moves to past_due, so the failure is only visible here
    if (
      invoice?.status === 'open' &&
      paymentIntent?.status === 'requires_payment_method'
    ) {
      throw new Error('The subscription payment failed');
    }

    return { requiresAction: false };
  }

  async checkDiscount(organization: Organization) {
    const customer = organization.paymentId;
    if (!process.env.STRIPE_DISCOUNT_ID || !customer) {
      return false;
    }

    // more than one, the last charge can be a pack of posts
    const list = await stripe.charges.list({
      customer,
      limit: 10,
    });

    if (!list.data.filter((f) => f.amount > 1000).length) {
      return false;
    }

    const currentUserSubscription = {
      data: (
        await stripe.subscriptions.list({
          customer,
          status: 'all',
          expand: ['data.discounts'],
        })
      ).data.find((f) => f.status === 'active' || f.status === 'trialing'),
    };

    if (!currentUserSubscription.data) {
      return false;
    }

    if (
      currentUserSubscription.data?.items.data[0]?.price.recurring?.interval ===
        'year' ||
      currentUserSubscription.data?.discounts.length
    ) {
      return false;
    }

    return true;
  }

  async applyDiscount(organization: Organization) {
    const customer = organization.paymentId;
    const check = await this.checkDiscount(organization);
    if (!check) {
      return false;
    }

    const currentUserSubscription = {
      data: (
        await stripe.subscriptions.list({
          customer,
          status: 'all',
          expand: ['data.discounts'],
        })
      ).data.find((f) => f.status === 'active' || f.status === 'trialing'),
    };

    await stripe.subscriptions.update(currentUserSubscription.data.id, {
      discounts: [
        {
          coupon: process.env.STRIPE_DISCOUNT_ID!,
        },
      ],
    });

    return true;
  }

  async checkSubscription(organizationId: string, subscriptionId: string) {
    const orgValue = await this._subscriptionService.checkSubscription(
      organizationId,
      subscriptionId
    );

    if (orgValue) {
      return 2;
    }

    const getCustomerSubscriptions = await this.getCustomerSubscriptions(
      organizationId
    );
    if (getCustomerSubscriptions.data.length === 0) {
      return 0;
    }

    if (
      getCustomerSubscriptions.data.find(
        (p) => p.metadata.uniqueId === subscriptionId
      )?.status === 'canceled'
    ) {
      return 1;
    }

    // the webhook is late or was lost, the poll does not wait for it
    try {
      await this.syncSubscription(organizationId);
    } catch (err) {
      console.error(
        'stripe_check_sync_failed',
        { organization_id: organizationId },
        err
      );
    }

    return 0;
  }

  async embedded(
    organizationId: string,
    userId: string,
    body: BillingSubscribeDto
  ) {
    const id = makeId(10);
    const org = await this._organizationService.getOrgById(organizationId);
    const customer = await this.createOrGetCustomer(org!);
    if ((await this.getLiveSubscriptions(customer)).length) {
      return { blocked: true };
    }
    const findPrice = await this.findOrCreatePrice(body);

    return this.createEmbeddedCheckout(
      id,
      customer,
      body,
      findPrice!.id,
      userId
    );
  }

  async subscribe(
    organizationId: string,
    userId: string,
    body: BillingSubscribeDto
  ) {
    const id = makeId(10);
    const org = await this._organizationService.getOrgById(organizationId);
    const customer = await this.createOrGetCustomer(org!);
    const findPrice = await this.findOrCreatePrice(body);

    const getCurrentSubscriptions =
      await this._subscriptionService.getSubscription(organizationId);

    if (!getCurrentSubscriptions) {
      return this.createCheckoutSession(
        id,
        customer,
        body,
        findPrice!.id,
        userId
      );
    }

    const currentUserSubscription = {
      data: (
        await stripe.subscriptions.list({
          customer,
          status: 'all',
        })
      ).data.filter((f) => f.status === 'active' || f.status === 'trialing'),
    };

    if (currentUserSubscription.data[0]?.status === 'trialing') {
      return this.startTrial(organizationId, userId, body);
    }

    try {
      await stripe.subscriptions.update(currentUserSubscription.data[0].id, {
        cancel_at_period_end: false,
        metadata: {
          service: 'gitroom',
          ...body,
          userId,
          id,
        },
        proration_behavior: 'always_invoice',
        items: [
          {
            id: currentUserSubscription.data[0].items.data[0].id,
            price: findPrice!.id,
            quantity: 1,
          },
        ],
      });

      const action = await this.getRequiredActionFromSubscription(
        currentUserSubscription.data[0].id
      );
      if (action.requiresAction) {
        return { id, ...action };
      }

      return { id };
    } catch (err) {
      const { url } = await this.createBillingPortalLink(customer);
      return {
        portal: url,
      };
    }
  }

  async paymentSucceeded(event: Stripe.InvoicePaymentSucceededEvent) {
    // the first payment of a new subscription makes the unpaid invoices of
    // the cancelled ones obsolete
    if (event.data.object.billing_reason === 'subscription_create') {
      await this.voidUnpaidInvoices(event.data.object.customer as string);
    }
    await this.resubscribeOnLatePayment(event.data.object);
    return { ok: true };
  }

  // An invoice left unpaid by a cancelled subscription stays payable. Paying
  // it buys one period on the same plan, starting now.
  // Never throws, it runs inside the invoice.payment_succeeded webhook.
  private async resubscribeOnLatePayment(invoice: Stripe.Invoice) {
    try {
      // only a renewal (or a trial's first charge) bills one full period at
      // the plan's price, a proration invoice from an upgrade does not
      const paidAt = invoice.status_transitions?.paid_at;
      const subscriptionId =
        invoice.parent?.subscription_details?.subscription ||
        (invoice as any).subscription;
      if (
        invoice.billing_reason !== 'subscription_cycle' ||
        !(invoice.amount_paid > 0) ||
        invoice.amount_remaining > 0 ||
        !paidAt ||
        !subscriptionId
      ) {
        return;
      }

      const subscription = await stripe.subscriptions.retrieve(
        typeof subscriptionId === 'string' ? subscriptionId : subscriptionId.id,
        { expand: ['discounts.source.coupon'] }
      );
      if (
        subscription.metadata?.service !== 'gitroom' ||
        subscription.status !== 'canceled'
      ) {
        return;
      }

      // only a payment made after the subscription ended is a late payment:
      // Stripe redelivers the event of an earlier payment when the webhook
      // was down, and canceled_at is the request time of a period-end cancel
      const endedAt = subscription.ended_at || subscription.canceled_at;
      if (!endedAt || paidAt <= endedAt) {
        return;
      }

      const customer = subscription.customer as string;
      const skipped = (reason: string) =>
        console.log('stripe_late_payment_resubscribe_skipped', {
          stripe_invoice_id: invoice.id,
          stripe_subscription_id: subscription.id,
          stripe_customer_id: customer,
          reason,
        });

      // runs once: not when a subscription is live, and not when one was
      // already created for this payment (the event may be redelivered later)
      const others = await stripe.subscriptions.list({
        customer,
        status: 'all',
        limit: 100,
      });
      if (
        others.data.some(
          (f) =>
            f.id !== subscription.id &&
            (f.created >= paidAt ||
              !['canceled', 'incomplete', 'incomplete_expired'].includes(
                f.status
              ))
        )
      ) {
        return skipped('other_subscription');
      }

      const org = await this._organizationService.getOrgByCustomerId(customer);
      if (!org || org.deletedAt) {
        return skipped('organization_missing');
      }
      // a lifetime deal, a store subscription or a row the webhooks have not
      // removed: the organization is not locked out, nothing to restore
      if (
        await this._subscriptionService.getSubscriptionByOrganizationId(org.id)
      ) {
        return skipped('organization_has_subscription');
      }
      // the rule every checkout applies: one subscription per email
      const team = await this._organizationService.getTeam(org.id);
      for (const { user } of (team?.users || []).filter(
        (u) => u.role === 'SUPERADMIN'
      )) {
        if (
          await this._userService.getUserWithActiveSubscriptionByEmail(
            user.email,
            user.id
          )
        ) {
          return skipped('other_account_subscribed');
        }
      }

      const { billing, period } = subscription.metadata as {
        billing: 'STANDARD' | 'PRO';
        period: 'MONTHLY' | 'YEARLY';
      };
      if (!pricing[billing] || !period) {
        return skipped('metadata_missing');
      }

      // the invoice must bill one period of the subscription's own price, an
      // upgrade after the invoice was issued swaps the item for a dearer one.
      // Webhook payloads follow the API version of the endpoint: pricing is
      // the 2025-03-31+ shape of a line, price the older one
      const item = subscription.items.data[0];
      const [line, ...moreLines] = invoice.lines?.data || [];
      const linePrice =
        line?.pricing?.price_details?.price || (line as any)?.price;
      if (
        !item ||
        !line ||
        moreLines.length ||
        (typeof linePrice === 'string' ? linePrice : linePrice?.id) !==
          item.price.id ||
        line.quantity !== item.quantity
      ) {
        return skipped('invoice_does_not_match_plan');
      }

      // the discounts the customer had keep applying, except a one-off coupon
      // (used up by the paid invoice) and a discount that has already ended
      const discounts = subscription.discounts
        .map((d) => (typeof d === 'string' ? null : d))
        .filter((d): d is Stripe.Discount => !!d && (!d.end || d.end > paidAt))
        .map((d) => d.source?.coupon)
        .filter(
          (c): c is Stripe.Coupon =>
            typeof c === 'object' && !!c && c.valid && c.duration !== 'once'
        )
        .map((c) => ({ coupon: c.id }));

      const card = await this.getCardKeptByInvoice(invoice.id, customer);
      const created = await stripe.subscriptions.create(
        {
          customer,
          ...(card ? { default_payment_method: card } : {}),
          items: [{ price: item.price.id, quantity: item.quantity }],
          ...(discounts.length ? { discounts } : {}),
          metadata: subscription.metadata,
          // Stripe rejects an anchor later than one period from its own
          // clock, so the period is counted from Stripe's payment time
          billing_cycle_anchor: dayjs(paidAt * 1000)
            .add(
              item.price.recurring!.interval_count,
              item.price.recurring!.interval
            )
            .unix(),
          proration_behavior: 'none',
        },
        { idempotencyKey: `resubscribe_${invoice.id}` }
      );
      console.log('stripe_late_payment_resubscribed', {
        stripe_invoice_id: invoice.id,
        stripe_subscription_id: subscription.id,
        stripe_new_subscription_id: created.id,
        stripe_payment_method_id: card || null,
        stripe_coupon_ids: discounts.map((d) => d.coupon),
      });

      await this.voidUnpaidInvoices(customer);
    } catch (err) {
      console.error(
        'stripe_late_payment_resubscribe_failed',
        {
          stripe_invoice_id: invoice.id,
          stripe_customer_id:
            typeof invoice.customer === 'string' ? invoice.customer : null,
        },
        err
      );
    }
  }

  // Never throws.
  private async getCardKeptByInvoice(invoiceId: string, customer: string) {
    try {
      const paid = (await this.getInvoicePaymentIntents(invoiceId)).find(
        (p) => p.status === 'succeeded'
      );
      const card =
        typeof paid?.payment_method === 'string'
          ? paid.payment_method
          : paid?.payment_method?.id;
      if (!card) {
        return undefined;
      }

      const owner = (await stripe.paymentMethods.retrieve(card)).customer;
      return (typeof owner === 'string' ? owner : owner?.id) === customer
        ? card
        : undefined;
    } catch (err) {
      console.error(
        'stripe_card_kept_by_invoice_failed',
        { stripe_invoice_id: invoiceId, stripe_customer_id: customer },
        err
      );
      return undefined;
    }
  }

  // Unpaid invoices of cancelled subscriptions stay payable, void them so
  // they can't be paid for a period that is no longer provided.
  // Never throws, a failure on one invoice does not stop the others.
  private async voidUnpaidInvoices(customer?: string | null) {
    try {
      if (!customer || !customer.startsWith('cus_')) {
        return;
      }

      const cancelled = (
        await stripe.subscriptions.list({
          customer,
          status: 'canceled',
          limit: 100,
        })
      ).data
        .filter((f) => f.metadata?.service === 'gitroom')
        .map((f) => f.id);
      if (!cancelled.length) {
        return;
      }

      for (const status of ['open', 'uncollectible'] as const) {
        const invoices = await stripe.invoices.list({
          customer,
          status,
          limit: 100,
        });
        for (const invoice of invoices.data) {
          const subscription =
            invoice.parent?.subscription_details?.subscription;
          const subscriptionId =
            typeof subscription === 'string' ? subscription : subscription?.id;
          if (!subscriptionId || !cancelled.includes(subscriptionId)) {
            continue;
          }

          try {
            await stripe.invoices.voidInvoice(invoice.id);
          } catch (err) {
            console.error(
              'stripe_void_unpaid_invoices_failed',
              { stripe_customer_id: customer, stripe_invoice_id: invoice.id },
              err
            );
          }
        }
      }
    } catch (err) {
      console.error(
        'stripe_void_unpaid_invoices_failed',
        { stripe_customer_id: customer },
        err
      );
    }
  }

  async getCharges(organizationId: string) {
    const org = await this._organizationService.getOrgById(organizationId);
    if (!org?.paymentId) {
      return [];
    }

    const charges = await stripe.charges.list({
      customer: org.paymentId,
      limit: 100,
    });

    const chargeList = charges.data
      .filter((f) => f.status === 'succeeded')
      .map((charge) => ({
        id: charge.id,
        amount: charge.amount,
        currency: charge.currency,
        created: charge.created,
        status: charge.status,
        refunded: charge.refunded,
        amount_refunded: charge.amount_refunded,
        disputed: charge.disputed,
        description: charge.description,
        receipt_url: charge.receipt_url || null,
        invoice: (charge as any).invoice || null,
      }));

    const invoiceIds = chargeList
      .map((c) => c.invoice)
      .filter((id): id is string => !!id && typeof id === 'string');

    const invoicePdfMap: Record<string, string> = {};
    for (const invoiceId of invoiceIds) {
      try {
        const inv = await stripe.invoices.retrieve(invoiceId);
        if (inv.invoice_pdf) {
          invoicePdfMap[invoiceId] = inv.invoice_pdf;
        }
      } catch {
        // ignore if invoice can't be fetched
      }
    }

    const disputedMap: Record<string, boolean> = {};
    for (const charge of chargeList.filter((f) => f.disputed)) {
      try {
        disputedMap[charge.id] = await this.hasUnresolvedDispute(charge.id);
      } catch {
        disputedMap[charge.id] = true;
      }
    }

    return chargeList.map((charge) => ({
      ...charge,
      disputed: !!disputedMap[charge.id],
      invoice_pdf:
        charge.invoice && invoicePdfMap[charge.invoice as string]
          ? invoicePdfMap[charge.invoice as string]
          : null,
    }));
  }

  private async hasUnresolvedDispute(chargeId: string) {
    const disputes = await stripe.disputes.list({ charge: chargeId });
    return disputes.data.some(
      (f) => f.status !== 'won' && f.status !== 'warning_closed'
    );
  }

  async refundCharges(organizationId: string, chargeIds: string[]) {
    const org = await this._organizationService.getOrgById(organizationId);
    if (!org?.paymentId) {
      throw new Error('No payment customer found for this organization');
    }

    const refunded: string[] = [];
    const failed: string[] = [];
    let reason: string | undefined = undefined;

    for (const chargeId of chargeIds) {
      try {
        if (await this.hasUnresolvedDispute(chargeId)) {
          failed.push(chargeId);
          reason =
            reason ||
            `Charge ${chargeId} was disputed and thus cannot be refunded`;
          continue;
        }
        await stripe.refunds.create({ charge: chargeId });
        refunded.push(chargeId);
      } catch (err) {
        console.error(
          'stripe_refund_charge_failed',
          { organization_id: organizationId, stripe_charge_id: chargeId },
          err
        );
        failed.push(chargeId);
        reason = reason || (err as any)?.message;
      }
    }

    return { refunded, failed, reason };
  }

  async cancelSubscription(organizationId: string) {
    const org = await this._organizationService.getOrgById(organizationId);
    if (!org?.paymentId) {
      throw new Error('No payment customer found for this organization');
    }

    const customer = org.paymentId;

    const subscriptions = await this.getLiveSubscriptions(customer);

    if (!subscriptions.length) {
      throw new Error('No active subscription found');
    }

    for (const subscription of subscriptions) {
      await stripe.subscriptions.cancel(subscription.id);
    }
    await this.voidUnpaidInvoices(customer);
    await this._subscriptionService.deleteSubscription(
      customer,
      STRIPE_PROVIDER
    );

    return { cancelled: true };
  }

  private mapSubscriptionDiscounts(subscription?: Stripe.Subscription) {
    return (subscription?.discounts || [])
      .filter(
        (discount): discount is Stripe.Discount => typeof discount !== 'string'
      )
      .map((discount) => {
        const coupon =
          typeof discount.source?.coupon === 'string'
            ? null
            : discount.source?.coupon;
        return {
          type: coupon?.percent_off ? 'percentage' : 'amount',
          value: coupon?.percent_off || (coupon?.amount_off || 0) / 100,
          duration: coupon?.duration || 'once',
          durationInMonths: coupon?.duration_in_months || null,
          remainingMonths: discount.end
            ? Math.max(
                0,
                Math.ceil(
                  (discount.end - Date.now() / 1000) / (30 * 24 * 60 * 60)
                )
              )
            : null,
        };
      });
  }

  private async getActiveStripeSubscription(paymentId?: string | null) {
    if (!paymentId || !paymentId.startsWith('cus_')) {
      return undefined;
    }

    return (
      await stripe.subscriptions.list({
        customer: paymentId,
        status: 'all',
        expand: ['data.discounts.source.coupon'],
      })
    ).data.find((f) => f.status === 'active' || f.status === 'trialing');
  }

  async getCouponInfo(organizationId: string) {
    const org = await this._organizationService.getOrgById(organizationId);
    const subscription =
      await this._subscriptionService.getSubscriptionByOrganizationId(
        organizationId
      );

    const stripeSubscription = await this.getActiveStripeSubscription(
      org?.paymentId
    );

    const coupons = this.mapSubscriptionDiscounts(stripeSubscription);
    const priceData = subscription
      ? pricing[subscription.subscriptionTier]
      : undefined;
    const monthlyPrice = priceData?.month_price || 0;

    let nextPayment: number | null = null;
    if (stripeSubscription) {
      try {
        const preview = await stripe.invoices.createPreview({
          customer: org!.paymentId!,
          subscription: stripeSubscription.id,
        });
        nextPayment = preview.total / 100;
      } catch (err) {
        /* no upcoming invoice */
      }
    }

    return {
      tier: subscription?.subscriptionTier || null,
      period: subscription?.period || null,
      isLifetime: !!subscription?.isLifetime,
      monthlyPrice,
      planPrice:
        subscription?.period === 'YEARLY'
          ? priceData?.year_price || 0
          : monthlyPrice,
      nextPayment,
      coupons,
      supported:
        !!subscription &&
        !!stripeSubscription &&
        subscription.period === 'MONTHLY' &&
        !subscription.isLifetime &&
        !coupons.length,
    };
  }

  async applyCoupon(
    organizationId: string,
    body: { type: string; value: number; months: number }
  ) {
    const info = await this.getCouponInfo(organizationId);
    if (!info.supported) {
      return {
        applied: false,
        reason: 'Applying a coupon is not supported for this user',
      };
    }

    if (
      body.type === 'percentage'
        ? body.value < 1 || body.value > 100
        : body.value < 1 || body.value > info.monthlyPrice
    ) {
      return { applied: false, reason: 'Invalid coupon value' };
    }

    const org = await this._organizationService.getOrgById(organizationId);
    const stripeSubscription = await this.getActiveStripeSubscription(
      org?.paymentId
    );

    if (!stripeSubscription) {
      return {
        applied: false,
        reason: 'No active subscription found for this customer',
      };
    }

    const coupon = await stripe.coupons.create({
      name: `Admin coupon for ${org!.name}`,
      ...(body.type === 'percentage'
        ? { percent_off: body.value }
        : { amount_off: Math.round(body.value * 100), currency: 'eur' }),
      ...(body.months === 1
        ? { duration: 'once' }
        : { duration: 'repeating', duration_in_months: body.months }),
      metadata: { service: 'gitroom', organizationId },
    });

    await stripe.subscriptions.update(stripeSubscription.id, {
      discounts: [
        {
          coupon: coupon.id,
        },
      ],
    });

    return { applied: true };
  }

  async cancelCoupon(organizationId: string) {
    const org = await this._organizationService.getOrgById(organizationId);
    const stripeSubscription = await this.getActiveStripeSubscription(
      org?.paymentId
    );

    if (!stripeSubscription) {
      return {
        cancelled: false,
        reason: 'No active subscription found for this customer',
      };
    }

    if (!stripeSubscription.discounts.length) {
      return {
        cancelled: false,
        reason: 'No coupon is applied to this subscription',
      };
    }

    await stripe.subscriptions.deleteDiscount(stripeSubscription.id);

    return { cancelled: true };
  }

  // What was bought in the last 14 days, the time a consumer has to withdraw. A
  // renewal does not count, a plan the customer moved to does.
  override async getWithdrawals(
    organizationId: string
  ): Promise<PaymentWithdrawal[]> {
    const customer = await this.getCustomerByOrganizationId(organizationId);
    if (!customer?.startsWith('cus_')) {
      return [];
    }

    const until = (boughtAt: number) =>
      dayjs.unix(boughtAt).add(14, 'day').endOf('day').unix();
    const withdrawals: PaymentWithdrawal[] = [];

    const subscription = (await this.getLiveSubscriptions(customer)).find(
      (f) => f.metadata?.service === 'gitroom' && f.status !== 'trialing'
    );
    if (subscription) {
      const invoices = await this.getPaidInvoices(subscription.id);
      const boughtAt = (invoice: Stripe.Invoice) =>
        invoice.status_transitions.paid_at || invoice.created;
      const first = findLast(invoices, (invoice) => invoice.amount_paid > 0);
      const bought = invoices.filter(
        (invoice) =>
          (invoice === first ||
            invoice.billing_reason === 'subscription_create' ||
            invoice.billing_reason === 'subscription_update') &&
          invoice.lines.data.some((line) => line.amount > 0) &&
          until(boughtAt(invoice)) >= dayjs().unix()
      );
      if (bought.length) {
        const paid = sumBy(invoices, (invoice) => invoice.amount_paid);
        const left = this.getUnusedAmount(invoices);
        const credit = await this.getPlanCredit(customer, invoices);
        // without the request to start at once nothing can be held back
        const refund =
          subscription.metadata.startNow === 'yes'
            ? left + credit
            : Math.max(
                left + credit,
                sumBy(bought, (invoice) => invoice.amount_paid)
              );
        withdrawals.push({
          id: subscription.id,
          tier: subscription.metadata.billing,
          paid: paid / 100,
          refund: Math.min(Math.ceil(refund), paid) / 100,
          credit: credit / 100,
          currency: invoices[0].currency,
          boughtAt: boughtAt(bought[0]),
          until: until(boughtAt(bought[0])),
        });
      }
    }

    const sessions = await stripe.checkout.sessions.list({
      customer,
      status: 'complete',
      limit: 100,
    });
    // the oldest packs are used first
    let pack = await this._subscriptionService.getPackPosts(organizationId);
    const refunded = await this._subscriptionService.getRefundedPacks(
      organizationId
    );
    for (const session of orderBy(sessions.data, 'created', 'desc')) {
      const posts = Number(session.metadata?.posts);
      if (
        session.mode !== 'payment' ||
        session.payment_status !== 'paid' ||
        session.metadata?.organizationId !== organizationId ||
        !(posts > 0) ||
        refunded.includes(session.id) ||
        until(session.created) < dayjs().unix()
      ) {
        continue;
      }

      const left = Math.min(posts, pack);
      pack -= left;
      if (!left) {
        continue;
      }

      const paid = session.amount_total || 0;
      withdrawals.push({
        id: session.id,
        posts: left,
        paid: paid / 100,
        refund:
          (session.metadata?.startNow === 'yes'
            ? Math.ceil((paid * left) / posts)
            : paid) / 100,
        currency: session.currency || 'eur',
        boughtAt: session.created,
        until: until(session.created),
      });
    }

    return withdrawals;
  }

  // The newest first
  private async getPaidInvoices(subscription: string) {
    const invoices = await stripe.invoices.list({
      subscription,
      status: 'paid',
      limit: 100,
    });
    return orderBy(
      invoices.data,
      (invoice) => invoice.status_transitions.paid_at || invoice.created,
      'desc'
    );
  }

  // The days that are left of the last paid invoice, at the price it had
  private getUnusedAmount([invoice]: Stripe.Invoice[]) {
    return sumBy(invoice?.lines.data || [], (line) =>
      line.amount > 0
        ? ((line.amount - sumBy(line.discount_amounts || [], 'amount')) *
            Math.max(line.period.end - dayjs().unix(), 0)) /
          (line.period.end - line.period.start)
        : 0
    );
  }

  // Moving to a cheaper plan leaves on the account what was already paid
  private async getPlanCredit(customer: string, invoices: Stripe.Invoice[]) {
    const credit = sumBy(invoices, (invoice) => Math.max(-invoice.total, 0));
    if (!credit) {
      return 0;
    }

    const { balance } = (await stripe.customers.retrieve(
      customer
    )) as Stripe.Customer;
    return Math.min(credit, Math.max(-balance, 0));
  }

  override async withdraw(organizationId: string, id: string) {
    const withdrawal = (await this.getWithdrawals(organizationId)).find(
      (f) => f.id === id
    );
    if (!withdrawal) {
      throw new BadRequestException('Nothing to withdraw from');
    }

    const payments: string[] = [];
    let amount = Math.round(withdrawal.refund * 100);
    if (withdrawal.posts) {
      const session = await stripe.checkout.sessions.retrieve(id);
      payments.push(session.payment_intent as string);
      if (
        !(await this._subscriptionService.removePostsPack(
          id,
          organizationId,
          withdrawal.posts
        ))
      ) {
        throw new BadRequestException('Nothing to withdraw from');
      }
    } else {
      for (const invoice of await this.getPaidInvoices(id)) {
        payments.push(
          ...(await this.getInvoicePaymentIntents(invoice.id))
            .filter((p) => p.status === 'succeeded')
            .map((p) => p.id)
        );
      }

      const customer = await this.getCustomerByOrganizationId(organizationId);
      await stripe.subscriptions.cancel(id, {
        cancellation_details: { comment: 'Withdrawal within 14 days' },
      });
      await this.voidUnpaidInvoices(customer);
      try {
        await this._subscriptionService.deleteSubscription(
          customer!,
          STRIPE_PROVIDER
        );
      } catch (err) {
        // the contract has ended and the money is due: the webhook of the
        // cancellation removes the plan
        console.error(
          'stripe_withdrawal_delete_failed',
          { stripe_subscription_id: id },
          err
        );
      }

      const credit = Math.round((withdrawal.credit || 0) * 100);
      if (credit) {
        try {
          await stripe.customers.createBalanceTransaction(
            customer!,
            { amount: credit, currency: withdrawal.currency },
            { idempotencyKey: `withdrawal_credit_${id}` }
          );
        } catch (err) {
          // still on the account of the customer: not refunded a second time
          amount = Math.max(amount - credit, 0);
          console.error(
            'stripe_withdrawal_credit_failed',
            { stripe_subscription_id: id },
            err
          );
        }
      }
      await this.reportCredit(organizationId, customer!);
    }

    return {
      ...withdrawal,
      refunded: (await this.refundPayments(id, payments, amount)) / 100,
    };
  }

  // Credit that another subscription or a voided invoice left on the account of
  // a customer who withdrew. Never throws, the contract has already ended.
  private async reportCredit(organizationId: string, customer: string) {
    try {
      const { balance } = (await stripe.customers.retrieve(
        customer
      )) as Stripe.Customer;
      if (balance < 0) {
        await this._billingEmailService.refundByHand(
          organizationId,
          customer,
          -balance / 100
        );
      }
    } catch (err) {
      console.error(
        'stripe_withdrawal_credit_check_failed',
        { stripe_customer_id: customer },
        err
      );
    }
  }

  // Never throws: the contract has already ended, so what could not be refunded
  // is returned to be paid back by hand.
  private async refundPayments(id: string, payments: string[], amount: number) {
    let left = amount;
    for (const payment of payments) {
      if (left <= 0) {
        break;
      }

      try {
        const { latest_charge } = await stripe.paymentIntents.retrieve(
          payment,
          { expand: ['latest_charge'] }
        );
        const charge = latest_charge as Stripe.Charge;
        const refundable = Math.min(
          charge.amount_captured - charge.amount_refunded,
          left
        );
        if (refundable <= 0) {
          continue;
        }

        await stripe.refunds.create(
          {
            payment_intent: payment,
            amount: refundable,
            reason: 'requested_by_customer',
            metadata: { withdrawal: id },
          },
          { idempotencyKey: `withdrawal_${id}_${payment}` }
        );
        left -= refundable;
      } catch (err) {
        console.error(
          'stripe_withdrawal_refund_failed',
          { stripe_payment_intent_id: payment, withdrawal: id },
          err
        );
      }
    }
    return amount - left;
  }

  async lifetimeDeal(organizationId: string, code: string) {
    const getCurrentSubscription =
      await this._subscriptionService.getSubscriptionByOrganizationId(
        organizationId
      );
    if (getCurrentSubscription && !getCurrentSubscription?.isLifetime) {
      throw new Error('You already have a non lifetime subscription');
    }

    try {
      const testCode = AuthService.fixedDecryption(code);
      const findCode = await this._subscriptionService.getCode(testCode);
      if (findCode) {
        return {
          success: false,
        };
      }

      const nextPackage = !getCurrentSubscription ? 'STANDARD' : 'PRO';
      const findPricing = pricing[nextPackage];

      await this._subscriptionService.createOrUpdateSubscription(
        STRIPE_PROVIDER,
        false,
        makeId(10),
        organizationId,
        getCurrentSubscription?.subscriptionTier === 'PRO'
          ? getCurrentSubscription.totalChannels + 5
          : findPricing.channel!,
        nextPackage,
        'MONTHLY',
        null,
        testCode,
        organizationId
      );
      return {
        success: true,
      };
    } catch (err) {
      console.log(err);
      return {
        success: false,
      };
    }
  }
}
