import { Injectable } from '@nestjs/common';
import { pricing, trial } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/pricing';
import { SubscriptionRepository } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.repository';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { Organization } from '@prisma/client';
import dayjs from 'dayjs';
import { makeId } from '@gitroom/nestjs-libraries/services/make.is';

@Injectable()
export class SubscriptionService {
  constructor(
    private readonly _subscriptionRepository: SubscriptionRepository,
    private readonly _integrationService: IntegrationService,
    private readonly _organizationService: OrganizationService
  ) {}

  getSubscriptionByOrganizationId(organizationId: string) {
    return this._subscriptionRepository.getSubscriptionByOrganizationId(
      organizationId
    );
  }

  // The plan of an organization and its month that contains the date. Limits
  // exist only where billing is on: a private instance has no plan.
  async getPlan(organizationId: string, date = new Date()) {
    if (!process.env.STRIPE_PUBLISHABLE_KEY) {
      return undefined;
    }

    const [subscription, org] = await Promise.all([
      this._subscriptionRepository.getSubscription(organizationId),
      this._organizationService.getOrgById(organizationId),
    ]);
    const plan = pricing[subscription?.subscriptionTier || 'FREE'];
    const start = dayjs(subscription?.createdAt || org?.createdAt);
    // every month is counted from the start, or a plan bought on the 31st
    // would move to the 28th after February
    let month = Math.max(dayjs(date).diff(start, 'month'), 0);
    if (!start.add(month + 1, 'month').isAfter(date)) {
      month += 1;
    }

    return {
      ...plan,
      metered_posts:
        subscription && org?.isTrailing
          ? Math.min(plan.metered_posts, trial.metered_posts)
          : plan.metered_posts,
      from: start.add(month, 'month').toDate(),
      to: start.add(month + 1, 'month').toDate(),
    };
  }

  // Every publication is written down when it happens: the date and the state
  // of a post can be changed later, and a repeated post stays a single one.
  // The post is already out, so a failure is logged and never thrown.
  async chargePost(id: string, organizationId: string) {
    if (!process.env.STRIPE_PUBLISHABLE_KEY) {
      return;
    }

    try {
      await this.chargeCredits(id, organizationId, 'posts', 1);
    } catch (err) {
      console.error('Error counting a published post:', err);
    }
  }

  countPublishedPosts(organizationId: string, from: Date) {
    return this._subscriptionRepository.getCreditsFrom(
      organizationId,
      dayjs(from),
      'posts'
    );
  }

  // The posts left on the platforms that charge us for every post: the ones of
  // the plan in the month of the date, then the ones of the packs.
  async getMeteredPosts(organizationId: string, date = new Date()) {
    const plan = await this.getPlan(organizationId, date);
    if (!plan) {
      return undefined;
    }

    const [used, pack] = await Promise.all([
      this._subscriptionRepository.getCreditsFrom(
        organizationId,
        dayjs(plan.from),
        'metered_posts'
      ),
      this.getPackPosts(organizationId),
    ]);

    return {
      included: plan.metered_posts,
      left: Math.max(plan.metered_posts - used, 0),
      pack,
      from: plan.from,
      to: plan.to,
    };
  }

  async getPackPosts(organizationId: string) {
    if (!process.env.STRIPE_PUBLISHABLE_KEY) {
      return 0;
    }

    return Math.max(
      await this._subscriptionRepository.getCreditsFrom(
        organizationId,
        dayjs(0),
        'metered_posts_pack'
      ),
      0
    );
  }

  // The post is already out, so a failure is logged and never thrown
  async chargeMeteredPosts(id: string, organizationId: string, posts: number) {
    try {
      const plan = await this.getMeteredPosts(organizationId);
      if (!plan) {
        return;
      }

      const included = Math.min(posts, plan.left);
      await this._subscriptionRepository.chargeMeteredPosts(
        id,
        organizationId,
        included,
        posts - included
      );
    } catch (err) {
      console.error('Error counting a metered post:', err);
    }
  }

  // Runs inside the payment webhooks, so a failure is logged and never thrown.
  // The id is the one of the payment: a repeated event adds the posts once.
  async addPostsPack(id: string, organizationId: string, posts: number) {
    try {
      const { count } = await this._subscriptionRepository.addCredits(
        `pack-${id}`,
        organizationId,
        'metered_posts_pack',
        posts
      );
      return count > 0;
    } catch (err) {
      console.error(
        'Error adding a paid pack of posts:',
        id,
        organizationId,
        err
      );
      return false;
    }
  }

  // Takes back the posts of a pack that is refunded, once
  async removePostsPack(id: string, organizationId: string, posts: number) {
    const { count } = await this._subscriptionRepository.addCredits(
      `pack-${id}-refunded`,
      organizationId,
      'metered_posts_pack',
      -posts
    );
    return count > 0;
  }

  // The payments of the packs that were refunded
  async getRefundedPacks(organizationId: string) {
    return (
      await this._subscriptionRepository.getRefundedPacks(organizationId)
    ).map(({ id }) => id.slice('pack-'.length, -'-refunded'.length));
  }

  useCredit<T>(
    organization: Organization,
    type = 'ai_images',
    func: () => Promise<T>
  ): Promise<T> {
    return this._subscriptionRepository.useCredit(organization, type, func);
  }

  getCode(code: string) {
    return this._subscriptionRepository.getCode(code);
  }

  // Customer-keyed flows must never touch a subscription owned by another provider
  private async isManagedBy(customerId: string, provider: string) {
    const current =
      await this._subscriptionRepository.getSubscriptionByCustomerId(
        customerId
      );
    return !current || current.provider === provider;
  }

  async deleteSubscription(customerId: string, provider: string) {
    const current =
      await this._subscriptionRepository.getSubscriptionByCustomerId(
        customerId
      );
    if (current && (current.isLifetime || current.provider !== provider)) {
      return { count: 0 };
    }
    await this.modifySubscription(
      customerId,
      pricing.FREE.channel || 0,
      'FREE'
    );
    return this._subscriptionRepository.deleteSubscriptionByCustomerId(
      customerId,
      provider
    );
  }

  // Store-managed subscriptions (RevenueCat etc.) have no Stripe customer, they are keyed by org
  async deleteSubscriptionByOrgId(organizationId: string, provider: string) {
    const current = await this._subscriptionRepository.getSubscriptionByOrgId(
      organizationId
    );
    if (!current || current.provider !== provider || current.isLifetime) {
      return false;
    }

    await this.modifySubscriptionByOrg(
      organizationId,
      pricing.FREE.channel || 0,
      'FREE'
    );
    return this._subscriptionRepository.deleteSubscriptionByOrgId(
      organizationId,
      provider
    );
  }

  updateCustomerId(organizationId: string, customerId: string) {
    return this._subscriptionRepository.updateCustomerId(
      organizationId,
      customerId
    );
  }

  updateCancelAt(organizationId: string, cancelAt: number | null) {
    return this._subscriptionRepository.updateCancelAt(
      organizationId,
      cancelAt
    );
  }

  async checkSubscription(organizationId: string, subscriptionId: string) {
    return await this._subscriptionRepository.checkSubscription(
      organizationId,
      subscriptionId
    );
  }

  async modifySubscriptionByOrg(
    organizationId: string,
    totalChannels: number,
    billing: 'FREE' | 'STANDARD' | 'TEAM' | 'PRO' | 'ULTIMATE'
  ) {
    if (!organizationId) {
      return false;
    }

    const getCurrentSubscription =
      (await this._subscriptionRepository.getSubscriptionByOrgId(
        organizationId
      ))!;

    const from = pricing[getCurrentSubscription?.subscriptionTier || 'FREE'];
    const to = pricing[billing];

    if (!to.all_channels) {
      await this._integrationService.disablePaidChannels(
        organizationId,
        !!(await this.getPackPosts(organizationId).catch(() => 0))
      );
    }

    const allChannels = await this._integrationService.getIntegrationsList(
      organizationId
    );
    const currentTotalChannels = allChannels.filter((f) => !f.disabled);

    if (currentTotalChannels.length > totalChannels) {
      await this._integrationService.disableIntegrations(
        organizationId,
        currentTotalChannels.length - totalChannels
      );
    }

    // channels are auto-disabled when a subscription lapses; once the new plan
    // can hold all of them and the limit grew, enable everything back (partial
    // enabling or same-plan updates would risk enabling channels the user
    // disabled on purpose)
    if (
      billing !== 'FREE' &&
      currentTotalChannels.length < allChannels.length &&
      allChannels.length <= totalChannels &&
      totalChannels > (getCurrentSubscription?.totalChannels || 0)
    ) {
      try {
        await this._integrationService.enableAllIntegrations(organizationId);
      } catch (err) {
        console.error(
          'Error enabling channels after subscription change:',
          err
        );
      }
    }

    if (from.members !== to.members) {
      await this._organizationService.limitTeamMembers(
        organizationId,
        to.members
      );
    }

    if (billing === 'FREE') {
      await this._integrationService.changeActiveCron(organizationId);
    }

    return true;
  }

  async modifySubscription(
    customerId: string,
    totalChannels: number,
    billing: 'FREE' | 'STANDARD' | 'TEAM' | 'PRO' | 'ULTIMATE'
  ) {
    if (!customerId) {
      return false;
    }

    const getOrgByCustomerId =
      await this._subscriptionRepository.getOrganizationByCustomerId(
        customerId
      );

    const getCurrentSubscription =
      (await this._subscriptionRepository.getSubscriptionByCustomerId(
        customerId
      ))!;

    if (
      !getOrgByCustomerId ||
      (getCurrentSubscription && getCurrentSubscription?.isLifetime)
    ) {
      return false;
    }

    const from = pricing[getCurrentSubscription?.subscriptionTier || 'FREE'];
    const to = pricing[billing];

    if (!to.all_channels) {
      await this._integrationService.disablePaidChannels(
        getOrgByCustomerId?.id!,
        !!(await this.getPackPosts(getOrgByCustomerId?.id!).catch(() => 0))
      );
    }

    const allChannels = await this._integrationService.getIntegrationsList(
      getOrgByCustomerId?.id!
    );
    const currentTotalChannels = allChannels.filter((f) => !f.disabled);

    if (currentTotalChannels.length > totalChannels) {
      await this._integrationService.disableIntegrations(
        getOrgByCustomerId?.id!,
        currentTotalChannels.length - totalChannels
      );
    }

    // channels are auto-disabled when a subscription lapses; once the new plan
    // can hold all of them and the limit grew, enable everything back (partial
    // enabling or same-plan updates would risk enabling channels the user
    // disabled on purpose)
    if (
      billing !== 'FREE' &&
      currentTotalChannels.length < allChannels.length &&
      allChannels.length <= totalChannels &&
      totalChannels > (getCurrentSubscription?.totalChannels || 0)
    ) {
      try {
        await this._integrationService.enableAllIntegrations(
          getOrgByCustomerId?.id!
        );
      } catch (err) {
        console.error(
          'Error enabling channels after subscription change:',
          err
        );
      }
    }

    if (from.members !== to.members) {
      await this._organizationService.limitTeamMembers(
        getOrgByCustomerId?.id!,
        to.members
      );
    }

    if (billing === 'FREE') {
      await this._integrationService.changeActiveCron(getOrgByCustomerId?.id!);
    }

    return true;
  }

  async createOrUpdateSubscription(
    provider: string,
    isTrailing: boolean,
    identifier: string,
    customerId: string,
    totalChannels: number,
    billing: 'STANDARD' | 'TEAM' | 'PRO' | 'ULTIMATE',
    period: 'MONTHLY' | 'YEARLY',
    cancelAt: number | null,
    code?: string,
    org?: string
  ) {
    if (!code) {
      if (!(await this.isManagedBy(customerId, provider))) {
        return {};
      }
      try {
        const load = await this.modifySubscription(
          customerId,
          totalChannels,
          billing
        );
        if (!load) {
          return {};
        }
      } catch (e) {
        // the plan was paid: it is stored anyway, channels and people can be
        // fixed by hand
        console.error('Error modifying subscription:', e);
      }
    }
    return this._subscriptionRepository.createOrUpdateSubscription(
      provider,
      isTrailing,
      identifier,
      customerId,
      totalChannels,
      billing,
      period,
      cancelAt,
      code,
      org ? { id: org } : undefined
    );
  }

  async createOrUpdateSubscriptionByOrg(
    isTrailing: boolean,
    organizationId: string,
    provider: string,
    identifier: string,
    totalChannels: number,
    billing: 'STANDARD' | 'TEAM' | 'PRO' | 'ULTIMATE',
    period: 'MONTHLY' | 'YEARLY',
    cancelAt: number | null
  ) {
    const current = await this._subscriptionRepository.getSubscriptionByOrgId(
      organizationId
    );
    if (current && (current.isLifetime || current.provider !== provider)) {
      return {};
    }

    try {
      const load = await this.modifySubscriptionByOrg(
        organizationId,
        totalChannels,
        billing
      );
      if (!load) {
        return {};
      }
    } catch (e) {
      console.error('Error modifying subscription:', e);
      return {};
    }

    return this._subscriptionRepository.createOrUpdateSubscription(
      provider,
      isTrailing,
      identifier,
      '',
      totalChannels,
      billing,
      period,
      cancelAt,
      undefined,
      { id: organizationId }
    );
  }

  getSubscriptionByIdentifier(identifier: string) {
    return this._subscriptionRepository.getSubscriptionByIdentifier(identifier);
  }

  // For work that is metered (minutes) and outlives a single call, so it can't
  // be wrapped in useCredit: the caller picks the id, charging twice is one
  // row, and the same id refunds it on failure
  chargeCredits(
    id: string,
    organizationId: string,
    type: string,
    credits: number
  ) {
    return this._subscriptionRepository.chargeCredits(
      id,
      organizationId,
      type,
      credits
    );
  }

  refundCredits(organizationId: string, id: string) {
    return this._subscriptionRepository.refundCredits(organizationId, id);
  }

  async getSubscription(organizationId: string) {
    return this._subscriptionRepository.getSubscription(organizationId);
  }

  private currentPeriodStart(subscriptionCreatedAt: Date) {
    let date = dayjs(subscriptionCreatedAt);
    while (date.isBefore(dayjs())) {
      date = date.add(1, 'month');
    }

    return date.subtract(1, 'month');
  }

  async resetCredits(organizationId: string, type: string) {
    const subscription = await this._subscriptionRepository.getSubscription(
      organizationId
    );

    if (!subscription) {
      return null;
    }

    const { count } = await this._subscriptionRepository.deleteCreditsFrom(
      organizationId,
      this.currentPeriodStart(subscription.createdAt),
      type
    );

    return { deleted: count };
  }

  async checkCredits(organization: Organization, checkType = 'ai_images') {
    // @ts-ignore
    const type = organization?.subscription?.subscriptionTier || 'FREE';

    if (type === 'FREE') {
      return { credits: 0 };
    }

    const checkFromMonth = this.currentPeriodStart(
      // @ts-ignore
      organization.subscription.createdAt
    );
    const imageGenerationCount =
      checkType === 'ai_images'
        ? pricing[type].image_generation_count
        : checkType === 'clipping_minutes'
        ? pricing[type].clipping_minutes
        : pricing[type].generate_videos;

    const totalUse = await this._subscriptionRepository.getCreditsFrom(
      organization.id,
      checkFromMonth,
      checkType
    );

    return {
      credits: imageGenerationCount - totalUse,
    };
  }

  async addSubscription(
    orgId: string,
    userId: string,
    subscription: any,
    provider: string
  ) {
    await this._subscriptionRepository.setCustomerId(orgId, userId);
    return this.createOrUpdateSubscription(
      provider,
      false,
      makeId(5),
      userId,
      pricing[subscription].channel!,
      subscription,
      'MONTHLY',
      null,
      undefined,
      orgId
    );
  }
}
