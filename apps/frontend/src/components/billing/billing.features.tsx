'use client';

import { useMemo } from 'react';
import { pricing } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/pricing';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

export const useBillingFeatures = (tier: string) => {
  const t = useT();
  return useMemo(() => {
    const plan = pricing[tier];
    return [
      {
        key: 'brands',
        label:
          plan.brands === 1
            ? t('billing_one_brand', '1 brand')
            : t('billing_brands', '{{total}} brands', { total: plan.brands }),
      },
      {
        key: 'channels',
        label: plan.all_channels
          ? t('billing_channels_all', '{{total}} channels, also TikTok and X', {
              total: plan.channel,
            })
          : t(
              'billing_channels_free',
              '{{total}} channels among Facebook, Instagram and YouTube',
              { total: plan.channel }
            ),
      },
      {
        key: 'members',
        label:
          plan.members === 1
            ? t('billing_one_person', '1 person')
            : t('billing_people', '{{total}} people', { total: plan.members }),
      },
      {
        key: 'posts',
        label:
          plan.posts_per_month > 10000
            ? t('billing_posts_no_limit', 'Posts without a monthly limit (fair use)')
            : t('billing_posts_a_month', '{{total}} posts a month', {
                total: plan.posts_per_month,
              }),
      },
      {
        key: 'metered',
        label: plan.metered_posts
          ? t('billing_x_posts_a_month', '{{total}} posts on X a month', {
              total: plan.metered_posts,
            })
          : t('billing_x_pack_only', 'Posts on X with a separate pack'),
      },
      ...(plan.public_api
        ? [
            {
              key: 'agents',
              label: t(
                'billing_agents',
                'Manage everything from Claude and ChatGPT'
              ),
            },
          ]
        : []),
    ];
  }, [tier, t]);
};
