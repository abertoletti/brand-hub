'use client';

import React, { FC, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@gitroom/react/form/button';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { Subscription } from '@prisma/client';
import ReactLoading from '@gitroom/frontend/components/layout/loading';
import { deleteDialog } from '@gitroom/react/helpers/delete.dialog';
import { useToaster } from '@gitroom/react/toaster/toaster';
import clsx from 'clsx';
import {
  postsPack,
  pricing,
  trial,
} from '@gitroom/nestjs-libraries/database/prisma/subscriptions/pricing';
import { FAQComponent } from '@gitroom/frontend/components/billing/faq.component';
import { useBillingFeatures } from '@gitroom/frontend/components/billing/billing.features';
import { BillingHistory } from '@gitroom/frontend/components/billing/billing.history.component';
import useSWR, { useSWRConfig } from 'swr';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { useRouter, useSearchParams } from 'next/navigation';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { FinishTrial } from '@gitroom/frontend/components/billing/finish.trial';
import { fromUtc } from '@gitroom/frontend/components/layout/set.timezone';
import { timer } from '@gitroom/helpers/utils/timer';
import { LogoutComponent } from '@gitroom/frontend/components/layout/logout.component';
import {
  PurchaseConsent,
  usePurchaseDialog,
} from '@gitroom/frontend/components/billing/purchase.dialog';
import { WithdrawalComponent } from '@gitroom/frontend/components/billing/withdrawal.component';
import i18next from '@gitroom/react/translation/i18next';
import { usePaymentAction } from '@gitroom/frontend/components/billing/use.payment.action';

type SubscriptionWithPlatform = Subscription & {
  platform?: 'web' | 'mobile';
};

export const Prorate: FC<{
  period: 'MONTHLY' | 'YEARLY';
  pack: 'STANDARD' | 'PRO';
}> = (props) => {
  const { period, pack } = props;
  const t = useT();
  const fetch = useFetch();
  const [quote, setQuote] = useState<{ period: string; pack: string; price: number }>();
  const price = quote?.period === period && quote.pack === pack ? quote.price : undefined;
  useEffect(() => {
    const request = new AbortController();
    const timeout = setTimeout(async () => {
      try {
        const response = await fetch('/billing/prorate', {
          method: 'POST',
          body: JSON.stringify({ period, billing: pack }),
          signal: request.signal,
        });
        const result = await response.json();
        if (!request.signal.aborted) setQuote({ period, pack, price: result.price });
      } catch {
        // A missing preview never changes the billed amount.
      }
    }, 500);
    return () => {
      request.abort();
      clearTimeout(timeout);
    };
  }, [fetch, period, pack]);
  // nothing is shown while the preview loads, the price is missing when it fails
  if (typeof price !== 'number') {
    return null;
  }
  return (
    <div className="animate-fadeIn">
      {t('pay_today', 'Pay Today')} {Math.max(price, 0).toFixed(2)} €
    </div>
  );
};

const creditTypes = ['ai_images', 'ai_videos', 'clipping_minutes'] as const;

const useLoadCredits = () => {
  const fetch = useFetch();
  return useCallback(
    async (
      type: (typeof creditTypes)[number]
    ): Promise<{ credits: number }> => {
      const response = await fetch(`/copilot/credits?type=${type}`);
      if (!response.ok) {
        throw new Error('Failed to load credits');
      }
      return response.json();
    },
    [fetch]
  );
};

const useCredits = (type: (typeof creditTypes)[number]) => {
  const loadCredits = useLoadCredits();
  return useSWR<{ credits: number }>(
    `/copilot/credits?type=${type}`,
    () => loadCredits(type),
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
    }
  );
};

const useRenewal = () => {
  const fetch = useFetch();
  return useSWR<{ renewsAt: number | null; trialing: boolean }>(
    '/billing/renewal',
    async () => {
      const response = await fetch('/billing/renewal');
      if (!response.ok) {
        throw new Error('Failed to load renewal date');
      }
      return response.json();
    },
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
    }
  );
};

const BillingCycle: FC<{
  tier: string;
  canceled: boolean;
}> = (props) => {
  const { tier, canceled } = props;
  const t = useT();
  const { data: renewal } = useRenewal();
  const { data: images } = useCredits('ai_images');
  const { data: videos } = useCredits('ai_videos');
  const { data: clipping } = useCredits('clipping_minutes');

  const usage = [
    {
      label: t('billing_ai_images', 'AI images'),
      total: pricing[tier]?.image_generation_count,
      left: images?.credits,
    },
    {
      label: t('billing_ai_videos', 'AI videos'),
      total: pricing[tier]?.generate_videos,
      left: videos?.credits,
    },
    {
      label: t('billing_clipping_minutes', 'Clipping minutes'),
      total: pricing[tier]?.clipping_minutes,
      left: clipping?.credits,
    },
  ].filter((p) => p.total);

  return (
    <div className="flex items-center gap-[16px] rounded-[12px] border border-newTableBorder bg-newBgColorInner shadow-previewShadow px-[24px] py-[20px] mobile:flex-col mobile:items-stretch mobile:p-[16px]">
      <div className="w-[48px] h-[48px] rounded-full bg-btnSimple text-btnText flex items-center justify-center shrink-0 mobile:hidden">
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <rect x="3" y="4" width="18" height="18" rx="2" />
          <path d="M16 2v4M8 2v4M3 10h18" />
        </svg>
      </div>
      <div className="flex-1 flex flex-col gap-[4px]">
        <div className="text-[16px] font-[600]">
          {t('billing_cycle', 'Billing cycle')}
        </div>
        <div className="text-[14px] text-textItemBlur">
          {!canceled && !!renewal?.renewsAt && (
            <>
              {t('billing_renews_on', 'Your plan renews on')}{' '}
              <bdi className="font-[600] text-newTextColor">
                {fromUtc(renewal.renewsAt * 1000).format('D MMM YYYY')}
              </bdi>
              {'. '}
            </>
          )}
          {!!usage.length &&
            t(
              'billing_ai_credits_reset_monthly',
              'AI credits reset every month.'
            )}
        </div>
      </div>
      <div className="flex gap-[8px] mobile:flex-col">
        {usage.map((p) => (
          <div
            key={p.label}
            className="flex flex-col gap-[2px] min-w-[120px] rounded-[8px] border border-newTableBorder px-[16px] py-[10px]"
          >
            <div className="text-[12px] text-textItemBlur">{p.label}</div>
            <div className="text-[16px] font-[600]">
              {typeof p.left === 'number' ? Math.max(p.left, 0) : '-'}
              <span className="text-[14px] font-[400] text-textItemBlur">
                {' / '}
                {p.total}
              </span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

const useMeteredPosts = (waiting: boolean) => {
  const fetch = useFetch();
  return useSWR<{ included: number; left: number; pack: number }>(
    '/billing/metered-posts',
    async () => {
      const response = await fetch('/billing/metered-posts');
      if (!response.ok) {
        throw new Error('Failed to load the posts on X');
      }
      return response.json();
    },
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      // the posts of a pack arrive with the Stripe webhook
      refreshInterval: waiting ? 5000 : 0,
    }
  );
};

const PostsPack: FC = () => {
  const t = useT();
  const fetch = useFetch();
  const toaster = useToaster();
  const queryParams = useSearchParams();
  const bought = !!queryParams.get('pack');
  const { data } = useMeteredPosts(bought);
  const [loading, setLoading] = useState(false);
  const purchase = usePurchaseDialog();

  const buy = useCallback(async () => {
    const consent = await purchase(
      t('billing_x_posts', 'Posts on X'),
      t(
        'billing_buy_pack',
        '{{total}} posts on X for {{price}} €, VAT included. You pay once and they do not expire.',
        { total: postsPack.posts, price: postsPack.price }
      ),
      t('billing_continue_to_payment', 'Continue to payment')
    );
    if (!consent) {
      return;
    }
    setLoading(true);
    const response = await fetch('/billing/posts-pack', {
      method: 'POST',
      body: JSON.stringify(consent),
    });
    const { url } = response.ok ? await response.json() : { url: null };
    if (url) {
      window.location.href = url;
      return;
    }
    toaster.show(
      t(
        'billing_x_pack_failed',
        'We could not open the payment page. Please try again.'
      ),
      'warning'
    );
    setLoading(false);
  }, [fetch, purchase, t, toaster]);

  if (typeof data?.included !== 'number') {
    return null;
  }

  return (
    <div className="flex items-center gap-[16px] rounded-[12px] border border-newTableBorder bg-newBgColorInner shadow-previewShadow px-[24px] py-[20px] mobile:flex-col mobile:items-stretch mobile:p-[16px]">
      <div className="flex-1 flex flex-col gap-[4px]">
        <div className="text-[16px] font-[600]">
          {t('billing_x_posts', 'Posts on X')}
        </div>
        <div className="text-[14px]">
          {data.included
            ? t(
                'billing_x_left',
                '{{left}} of {{total}} left this month in your plan',
                { left: data.left, total: data.included }
              )
            : t(
                'billing_x_free',
                'Your plan does not include posts on X. With a pack you can connect X and publish.'
              )}
          {!!data.pack && (
            <>
              {' · '}
              {t('billing_x_pack_left', '{{total}} left from your packs', {
                total: data.pack,
              })}
            </>
          )}
        </div>
        <div className="text-[14px] text-textItemBlur">
          {t(
            'billing_x_link',
            'A post with a link counts as 15, because X charges much more for it. The posts of a pack do not expire.'
          )}
        </div>
        {bought && (
          <div className="text-[14px] text-textItemBlur">
            {t(
              'billing_x_pack_paid',
              'Thank you! The posts of your pack appear here as soon as the payment is confirmed.'
            )}
          </div>
        )}
      </div>
      <button
        type="button"
        disabled={loading}
        onClick={buy}
        className="h-[44px] px-[16px] rounded-[8px] bg-btnSimple text-btnText text-[14px] font-[500] hover:opacity-80 transition-opacity disabled:opacity-50"
      >
        {t('billing_x_buy', 'Buy {{total}} posts for {{price}} €', {
          total: postsPack.posts,
          price: postsPack.price,
        })}
      </button>
    </div>
  );
};

type PlanAction = {
  label: string;
  onClick?: () => void;
  disabled?: boolean;
  variant: 'primary' | 'simple' | 'current' | 'danger';
};

const planButton = {
  primary: 'bg-btnPrimary text-white',
  simple: 'bg-btnSimple text-btnText hover:opacity-80',
  current: 'bg-newBgLineColor text-textItemBlur',
  danger: 'bg-red-500 text-white hover:bg-red-600',
};

const PlanCard: FC<{
  name: string;
  price: number;
  yearly: boolean;
  current: boolean;
  action: PlanAction;
  loading: boolean;
  disabled: boolean;
  note?: React.ReactNode;
}> = (props) => {
  const { name, price, yearly, current, action, loading, disabled, note } =
    props;
  const t = useT();
  const features = useBillingFeatures(name);

  return (
    <div
      className={clsx(
        'relative flex flex-col gap-[20px] rounded-[12px] border p-[24px] mobile:p-[20px]',
        current
          ? 'border-transparent bg-gradient-to-b from-seventh to-btnPrimary text-white shadow-lg'
          : 'border-newTableBorder bg-newBgColorInner shadow-previewShadow'
      )}
    >
      {[
        'top-[10px] start-[10px]',
        'top-[10px] end-[10px]',
        'bottom-[10px] start-[10px]',
        'bottom-[10px] end-[10px]',
      ].map((position) => (
        <span
          key={position}
          className={clsx(
            'absolute w-[8px] h-[8px] rounded-full border pointer-events-none',
            position,
            current
              ? 'border-white/25 bg-white/10'
              : 'border-newTableBorder bg-newBgColor'
          )}
        />
      ))}
      <div className="flex items-center justify-between gap-[8px] min-h-[26px]">
        <div className="text-[18px] font-[600]">
          {name === 'FREE'
            ? t('billing_free_plan', 'Free')
            : pricing[name].name}
        </div>
        {current && (
          <div className="flex items-center gap-[6px] h-[26px] px-[10px] rounded-full bg-white/15 text-[12px] font-[600] uppercase whitespace-nowrap">
            <span className="w-[6px] h-[6px] rounded-full bg-[#32D583]" />
            {t('active', 'Active')}
          </div>
        )}
      </div>
      <div className="flex items-baseline gap-[6px]">
        <div className="text-[40px] leading-[48px] font-[600] tracking-tight">
          {price} €
        </div>
        <div
          className={clsx(
            'text-[14px]',
            current ? 'text-white/70' : 'text-textItemBlur'
          )}
        >
          {yearly
            ? t('billing_per_year', '/ year')
            : t('billing_per_month', '/ month')}
        </div>
      </div>
      <div className="relative flex flex-col mb-[8px]">
        <button
          type="button"
          onClick={action.onClick}
          disabled={disabled}
          className={clsx(
            'h-[44px] px-[16px] rounded-[8px] text-[15px] font-[600] flex items-center justify-center transition-all',
            current
              ? action.variant === 'current'
                ? 'bg-white/15 text-white'
                : 'bg-white text-btnPrimary hover:bg-white/90'
              : planButton[action.variant],
            disabled ? 'cursor-default' : 'cursor-pointer',
            disabled && action.variant !== 'current' && 'opacity-50'
          )}
        >
          {loading ? (
            <ReactLoading
              type="spin"
              color="currentColor"
              width={18}
              height={18}
            />
          ) : (
            action.label
          )}
        </button>
        {!!note && (
          <div
            className={clsx(
              'absolute top-full inset-x-0 h-[28px] flex items-center justify-center text-[12px]',
              current ? 'text-white/70' : 'text-textItemBlur'
            )}
          >
            {note}
          </div>
        )}
      </div>
      <div
        className={clsx(
          'h-[1px]',
          current ? 'bg-white/15' : 'bg-newTableBorder'
        )}
      />
      <div className="flex flex-col gap-[12px] text-[14px] leading-[20px]">
        {features.map((feature) => (
          <div
            key={feature.key}
            className={clsx(
              'flex gap-[10px]',
              current ? 'text-white' : 'text-newTextColor/90'
            )}
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="20"
              height="20"
              viewBox="0 0 20 20"
              fill="none"
              className={clsx(
                'shrink-0',
                current ? 'text-white/75' : 'text-forth'
              )}
            >
              <circle
                cx="10"
                cy="10"
                r="7.75"
                stroke="currentColor"
                strokeWidth="1.5"
              />
              <path
                d="M7 10.25L9 12.25L13 8.25"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <div>{feature.label}</div>
          </div>
        ))}
      </div>
    </div>
  );
};

const Accept: FC<{ resolve: (res: boolean) => void }> = ({ resolve }) => {
  const [loading, setLoading] = useState(false);
  const fetch = useFetch();
  const toaster = useToaster();
  const t = useT();

  const apply = useCallback(async () => {
    setLoading(true);
    await fetch('/billing/apply-discount', {
      method: 'POST',
    });

    resolve(true);
    toaster.show(
      t('billing_discount_applied', '50% discount applied successfully')
    );
  }, [fetch, resolve, t, toaster]);

  return (
    <div>
      <div className="mb-[20px]">
        {t(
          'billing_discount_offer',
          'Would you accept 50% discount for 3 months instead? 🙏🏻'
        )}
      </div>
      <div className="mb-[20px] text-[14px] text-textItemBlur">
        {t(
          'billing_discount_modal_still_active',
          'Your subscription is still active. Choose one of the options below to continue.'
        )}
      </div>
      <div className="flex gap-[10px]">
        <Button loading={loading} onClick={apply}>
          {t('billing_discount_apply', 'Apply 50% discount for 3 months')}
        </Button>
        <Button onClick={() => resolve(false)} className="!bg-red-800">
          {t('billing_discount_refuse', 'Cancel my subscription')}
        </Button>
      </div>
    </div>
  );
};
export const MainBillingComponent: FC<{
  sub?: SubscriptionWithPlatform;
}> = (props) => {
  const { sub } = props;
  const { isGeneral } = useVariables();
  const { mutate } = useSWRConfig();
  const fetch = useFetch();
  const toast = useToaster();
  const paymentAction = usePaymentAction();
  const user = useUser();
  const modal = useModals();
  const router = useRouter();
  const t = useT();
  const queryParams = useSearchParams();
  const purchase = usePurchaseDialog();
  // back from adding a card, after the customer already agreed to pay
  const [finishTrial, setFinishTrial] = useState<
    Partial<PurchaseConsent> | false
  >(queryParams.get('finishTrial') === 'card' ? {} : false);

  const planPrice = useCallback(
    (name: string, yearly: boolean) =>
      t(
        'billing_buy_plan',
        '{{plan}}: {{price}} € {{period}}, VAT included. It renews by itself until you cancel, and you can cancel at any time.',
        {
          plan: pricing[name].name,
          price: yearly ? pricing[name].year_price : pricing[name].month_price,
          period: yearly
            ? t('billing_per_year', '/ year')
            : t('billing_per_month', '/ month'),
          interpolation: { escapeValue: false },
        }
      ),
    [t]
  );

  const requestTrialConsent = useCallback(() =>
    purchase(
      t('trial', 'Trial'),
      `${planPrice(sub!.subscriptionTier, sub!.period === 'YEARLY')} ${t(
        'finish_trial_confirmation',
        'Your subscription starts today and the first payment is charged now. If you have not added a card yet, you do it on the next page.'
      )}`,
      t('finish_trial_charge_me_now', 'End trial and pay now')
    ), [sub, planPrice, purchase, t]);

  const finishTrialNow = useCallback(async () => {
    const consent = await requestTrialConsent();
    if (consent) setFinishTrial(consent);
  }, [requestTrialConsent]);

  // A link from a trial notice opens the consent dialog once.
  const prompted = useRef(false);
  useEffect(() => {
    if (prompted.current || queryParams.get('finishTrial') !== 'true' || !sub || !user?.isTrailing) return;
    prompted.current = true;
    requestTrialConsent().then((consent) => {
      if (consent) setFinishTrial(consent);
    });
  }, [queryParams, requestTrialConsent, sub, user?.isTrailing]);

  const [subscription, setSubscription] = useState<
    SubscriptionWithPlatform | undefined
  >(sub);
  // a trial always has an end date, a payment that failed has none
  const trialing = !!user?.isTrailing && !!subscription?.cancelAt;
  const [loading, setLoading] = useState<boolean>(false);
  // which button started the request, so only that one shows a spinner
  const [clicked, setClicked] = useState('');
  const [period, setPeriod] = useState<'MONTHLY' | 'YEARLY'>(
    subscription?.period || 'MONTHLY'
  );
  const [monthlyOrYearly, setMonthlyOrYearly] = useState<'on' | 'off'>(
    period === 'MONTHLY' ? 'off' : 'on'
  );
  // Keep optimistic edits until SWR delivers a new subscription.
  const [previous, setPrevious] = useState(sub);
  if (previous !== sub) {
    setPrevious(sub);
    setSubscription(sub);
    const nextPeriod = sub?.period || 'MONTHLY';
    if (period !== nextPeriod) {
      setPeriod(nextPeriod);
      setMonthlyOrYearly(nextPeriod === 'MONTHLY' ? 'off' : 'on');
    }
  }
  const loadCredits = useLoadCredits();
  // credits follow the plan stored by the Stripe webhook: wait for it, then
  // show the new plan's totals and credits together
  const showConfirmedPlan = useCallback(
    async function pollPlan(billing: string, period: string, attempt = 0) {
      try {
        const current = await (await fetch('/user/subscription')).json();
        if (
          current?.subscription?.subscriptionTier !== billing ||
          current?.subscription?.period !== period
        ) {
          if (attempt < 9) {
            await timer(1000);
            return pollPlan(billing, period, attempt + 1);
          }
          return;
        }
        const credits = await Promise.all(creditTypes.map(loadCredits));
        creditTypes.forEach((type, index) =>
          mutate(`/copilot/credits?type=${type}`, credits[index], {
            revalidate: false,
          })
        );
        mutate('/user/subscription', current, { revalidate: false });
      } catch (err) {}
    },
    [fetch, loadCredits, mutate]
  );
  const updatePayment = useCallback(async () => {
    const response = await fetch('/billing/portal');
    const { portal } = response.ok ? await response.json() : { portal: null };
    if (portal) {
      window.location.href = portal;
      return;
    }
    toast.show(
      t(
        'billing_x_pack_failed',
        'We could not open the payment page. Please try again.'
      ),
      'warning'
    );
  }, [fetch, t, toast]);
  const currentPackage = useMemo(() => {
    if (!subscription) {
      return 'FREE';
    }
    if (period === 'YEARLY' && monthlyOrYearly === 'off') {
      return '';
    }
    if (period === 'MONTHLY' && monthlyOrYearly === 'on') {
      return '';
    }
    return subscription?.subscriptionTier;
  }, [subscription, monthlyOrYearly, period]);
  const showOtherAccount = useCallback(
    () =>
      deleteDialog(
        t(
          'billing_other_account_subscribed',
          'Another account with this email already has an active subscription. Please log off and sign in to that account to manage your subscription.'
        ),
        t('ok', 'OK'),
        t('already_subscribed', 'Already subscribed')
      ),
    [t]
  );
  const startTrial = useCallback(
    (billing: string) => async () => {
      setLoading(true);
      const response = await fetch('/billing/start-trial', {
        method: 'POST',
        body: JSON.stringify({
          period: monthlyOrYearly === 'on' ? 'YEARLY' : 'MONTHLY',
          billing,
          language: i18next.resolvedLanguage,
        }),
      });
      const { id, blocked } = response.ok
        ? await response.json()
        : { id: '', blocked: false };
      if (id) {
        // the channels saved in the page are from before the trial
        mutate('/integrations/list', undefined, { revalidate: false });
        router.push('/connect?check=' + encodeURIComponent(id));
        return;
      }
      setLoading(false);
      if (blocked) {
        await showOtherAccount();
        return;
      }
      toast.show(
        t(
          'billing_trial_failed',
          'We could not start the trial. Please try again.'
        ),
        'warning'
      );
    },
    [fetch, monthlyOrYearly, mutate, router, showOtherAccount, t, toast]
  );
  const moveToCheckout = useCallback(
    (billing: 'STANDARD' | 'PRO' | 'FREE', reactivate = false) =>
      async () => {
        if (reactivate) {
          setLoading(true);
          const response = await fetch('/billing/cancel', {
            method: 'POST',
            body: JSON.stringify({ cancel: false }),
          });
          if (!response.ok) {
            setLoading(false);
            toast.show(
              t(
                'billing_change_failed',
                'We could not change your plan. Reload the page and try again.'
              ),
              'warning'
            );
            return;
          }
          const { cancel_at } = await response.json();
          setSubscription((subs) => ({
            ...subs!,
            cancelAt: cancel_at,
          }));

          toast.show(
            t('billing_reactivated', 'Your subscription is active again')
          );
          setLoading(false);
          return;
        }

        const messages = [];
        if (
          pricing[billing].members <
          pricing[subscription?.subscriptionTier!]?.members
        ) {
          let hasMembers = true;
          try {
            const team = await (await fetch('/settings/team')).json();
            hasMembers =
              !Array.isArray(team?.users) ||
              team.users.length > pricing[billing].members;
          } catch (err: any) {
            // keep the warning when the team cannot be loaded
          }
          if (hasMembers) {
            messages.push(
              t(
                'billing_fewer_people',
                'The new plan includes fewer people than your team has. The members who joined last will lose access until you upgrade again.'
              )
            );
          }
        }
        if (billing === 'FREE') {
          if (
            subscription?.cancelAt ||
            (await deleteDialog(
              [
                t(
                  'billing_cancel_confirmation',
                  'You keep your plan until the end of the period you have already paid, then you move to the Free plan. Nothing more is charged.'
                ),
                ...messages,
              ].join(' '),
              t('billing_cancel_yes', 'Yes, cancel'),
              t('cancel_subscription_1', 'Cancel subscription'),
              t('billing_cancel_no', 'No, keep it')
            ))
          ) {
            try {
              const checkDiscount = await (
                await fetch('/billing/check-discount')
              ).json();
              if (checkDiscount.offerCoupon) {
                const info = await new Promise((res) => {
                  modal.openModal({
                    title: t('billing_before_you_cancel', 'Before you cancel'),
                    withCloseButton: true,
                    onClose: () => {
                      toast.show(
                        t(
                          'billing_subscription_not_cancelled',
                          'Your subscription was not cancelled'
                        ),
                        'warning'
                      );
                      res(true);
                    },
                    classNames: {
                      modal: 'bg-transparent text-textColor',
                    },
                    children: <Accept resolve={res} />,
                  });
                });

                modal.closeAll();

                if (info) {
                  return;
                }
              }

              setLoading(true);
              const response = await fetch('/billing/cancel', {
                method: 'POST',
                body: JSON.stringify({
                  cancel: true,
                  language: i18next.resolvedLanguage,
                }),
              });
              if (!response.ok) {
                throw new Error(`status ${response.status}`);
              }
              const { cancel_at } = await response.json();
              setSubscription((subs) => ({
                ...subs!,
                cancelAt: cancel_at,
              }));
              toast.show(
                t(
                  'billing_cancelled',
                  'Your subscription is cancelled. We sent you an email with the date it ends.'
                )
              );
            } catch (err) {
              toast.show(
                t(
                  'billing_cancel_failed',
                  'We could not cancel your subscription. Please try again or contact support.'
                ),
                'warning'
              );
            }
            setLoading(false);
          }
          return;
        }
        if (
          messages.length &&
          !(await deleteDialog(
            messages.join(', '),
            t('continue', 'Continue')
          ))
        ) {
          return;
        }
        // another plan in the days of a trial is not paid
        const consent = trialing
          ? { language: i18next.resolvedLanguage }
          : await purchase(
              pricing[billing].name,
              `${planPrice(billing, monthlyOrYearly === 'on')}${
                subscription
                  ? ` ${t(
                      'billing_buy_difference',
                      'The new plan starts today. What you have already paid and not used is deducted from the price.'
                    )}`
                  : ''
              }`,
              subscription
                ? t('billing_pay_difference', 'Confirm and pay the difference')
                : t('billing_continue_to_payment', 'Continue to payment')
            );
        if (!consent) {
          return;
        }
        setLoading(true);
        const response = await fetch(
          trialing ? '/billing/start-trial' : '/billing/subscribe',
          {
            method: 'POST',
            body: JSON.stringify({
              period: monthlyOrYearly === 'on' ? 'YEARLY' : 'MONTHLY',
              billing,
              ...consent,
            }),
          }
        );
        if (!response.ok) {
          setLoading(false);
          toast.show(
            t(
              'billing_change_failed',
              'We could not change your plan. Reload the page and try again.'
            ),
            'warning'
          );
          return;
        }
        const { url, portal, blocked, requiresAction, clientSecret } =
          await response.json();
        if (blocked) {
          setLoading(false);
          await showOtherAccount();
          return;
        }
        if (url) {
          window.location.href = url;
          return;
        }
        if (portal) {
          if (
            await deleteDialog(
              t(
                'billing_card_failed',
                'We could not charge your card. Please update your payment method.'
              ),
              t('billing_update_payment_method', 'Update payment method'),
              t('billing_payment_method', 'Payment method')
            )
          ) {
            window.open(portal);
          }
        } else {
          if (requiresAction) {
            const { error } = await paymentAction(clientSecret);
            if (error) {
              toast.show(error, 'warning');
              setLoading(false);
              return;
            }
          }
          setPeriod(monthlyOrYearly === 'on' ? 'YEARLY' : 'MONTHLY');
          setSubscription((subs) => ({
            ...subs!,
            subscriptionTier: billing,
            cancelAt: trialing ? subs!.cancelAt : null,
          }));
          mutate(
            '/user/self',
            {
              ...user,
              tier: billing,
            },
            {
              revalidate: false,
            }
          );
          mutate('/billing/invoices');
          mutate('/billing/renewal');
          showConfirmedPlan(
            billing,
            monthlyOrYearly === 'on' ? 'YEARLY' : 'MONTHLY'
          );
          mutate('/billing/withdrawals');
          toast.show(t('billing_updated', 'Your plan is updated'));
        }
        setLoading(false);
      },
    [
      subscription,
      t,
      trialing,
      purchase,
      planPrice,
      monthlyOrYearly,
      fetch,
      toast,
      modal,
      showOtherAccount,
      mutate,
      user,
      showConfirmedPlan,
      paymentAction,
    ]
  );
  if (user?.isLifetime) {
    router.replace('/');
    return null;
  }
  if (subscription?.platform && subscription.platform !== 'web') {
    return (
      <div className="flex flex-col gap-[16px]">
        <div className="text-[20px]">{t('plans', 'Plans')}</div>
        <div className="flex flex-col items-center gap-[8px] rounded-[8px] bg-newBgColorInner p-[24px] text-center">
          <div className="text-[18px]">
            {t('subscription_managed_by', 'Your subscription is managed by')}{' '}
            <span className="capitalize">{subscription.provider}</span>
          </div>
          <div className="text-[14px] opacity-70">
            {t(
              'subscription_manage_on_platform',
              'Please go to {{platform}} to manage it',
              { platform: subscription.platform }
            )}
          </div>
        </div>
        <FAQComponent />
        <div className="flex justify-center mt-[20px]">
          <LogoutComponent />
        </div>
      </div>
    );
  }
  const yearly = monthlyOrYearly === 'on';
  const tiers = Object.keys(pricing);
  const currentTier = subscription?.subscriptionTier || 'FREE';
  // a subscription is cancelled with its own button below
  const plans = tiers.filter(
    (name) => !isGeneral || name !== 'FREE' || !subscription
  );

  const canTry = !subscription && !!user?.allowTrial;

  const planAction = (name: string): PlanAction => {
    if (currentPackage === name && trialing) {
      return {
        label: t('finish_trial_charge_me_now', 'End trial and pay now'),
        onClick: finishTrialNow,
        variant: 'primary',
      };
    }
    if (currentPackage !== name && trialing) {
      return {
        label: t('billing_try_plan', 'Try this plan'),
        onClick: moveToCheckout(name as 'STANDARD' | 'PRO'),
        variant: 'simple',
      };
    }
    if (currentPackage === name && subscription?.cancelAt) {
      return {
        label: t('reactivate_subscription', 'Reactivate subscription'),
        onClick: moveToCheckout('FREE', true),
        variant: 'primary',
      };
    }
    if (currentPackage === name) {
      return {
        label: t('billing_current_plan', 'Current Plan'),
        disabled: true,
        variant: 'current',
      };
    }
    if (name === 'FREE') {
      return {
        label: subscription?.cancelAt
          ? t('billing_downgrade_on', 'Downgrade on {{date}}', {
              date: fromUtc(subscription.cancelAt).format('D MMM YYYY'),
            })
          : t('cancel_subscription_1', 'Cancel subscription'),
        onClick: moveToCheckout('FREE'),
        disabled: !!subscription?.cancelAt,
        variant: 'danger',
      };
    }
    if (canTry) {
      return {
        label: t('billing_try_free', 'Try it free'),
        onClick: startTrial(name),
        variant: 'primary',
      };
    }
    const direction = tiers.indexOf(name) - tiers.indexOf(currentTier);
    return {
      label: !subscription
        ? t('billing_purchase', 'Purchase')
        : direction > 0
        ? t('billing_upgrade', 'Upgrade')
        : direction < 0
        ? t('billing_downgrade', 'Downgrade')
        : yearly
        ? t('billing_switch_to_yearly', 'Switch to yearly')
        : t('billing_switch_to_monthly', 'Switch to monthly'),
      onClick: moveToCheckout(name as 'STANDARD' | 'PRO'),
      variant: !!subscription && direction < 0 ? 'simple' : 'primary',
    };
  };

  return (
    <div className="flex flex-col gap-[24px]">
      {finishTrial && (
        <FinishTrial
          consent={finishTrial}
          close={() => {
            setFinishTrial(false);
            mutate('/user/self');
            mutate('/user/subscription');
            mutate('/billing/withdrawals');
            mutate('/billing/invoices');
            mutate('/billing/renewal');
          }}
        />
      )}
      <div className="flex items-center gap-[16px] mobile:flex-col mobile:items-stretch">
        <div className="flex-1 flex flex-col gap-[4px]">
          <div className="text-[20px] font-[600]">
            {t('billing_and_subscription', 'Billing & Subscription')}
          </div>
          <div className="text-[14px] text-textItemBlur">
            {t(
              'billing_and_subscription_description',
              'Keep track of your subscription, update your payment method and download your invoices'
            )}{'. '}
            {t('billing_vat_included', 'Prices include VAT')}
          </div>
        </div>
        <div className="flex p-[4px] border border-newTableBorder rounded-[8px] text-[14px] font-[500] select-none">
          <div
            onClick={() => setMonthlyOrYearly('off')}
            className={clsx(
              'h-[34px] px-[16px] rounded-[6px] flex items-center justify-center mobile:flex-1',
              !yearly ? 'bg-boxFocused text-textItemFocused' : 'cursor-pointer'
            )}
          >
            {t('billing_monthly', 'Monthly')}
          </div>
          <div
            onClick={() => setMonthlyOrYearly('on')}
            className={clsx(
              'h-[34px] px-[16px] rounded-[6px] flex items-center justify-center gap-[8px] mobile:flex-1',
              yearly ? 'bg-boxFocused text-textItemFocused' : 'cursor-pointer'
            )}
          >
            {t('billing_yearly', 'Yearly')}
            <div className="bg-forth text-white text-[12px] px-[6px] rounded-[4px] whitespace-nowrap">
              {t('billing_two_months_free', '2 months free')}
            </div>
          </div>
        </div>
      </div>
      {(canTry || trialing) && (
        <div className="flex items-center gap-[12px] rounded-[12px] border border-newTableBorder bg-newBgColorInner px-[16px] py-[12px] text-[14px]">
          <div className="w-[8px] h-[8px] rounded-full bg-[#32D583] shrink-0" />
          <div>
            {trialing && (
              <>
                {t('billing_trial_until', 'You are trying {{plan}} until', {
                  plan: pricing[currentTier].name,
                })}{' '}
                <bdi className="font-[600]">
                  {fromUtc(subscription!.cancelAt!).format('D MMM YYYY')}
                </bdi>
                {'. '}
              </>
            )}
            {t(
              'billing_trial_offer',
              'You can try the paid plans for {{days}} days, without a card. Nothing is charged: at the end you go back to the Free plan, unless you choose to subscribe. The trial includes {{total}} posts on X.',
              { days: trial.days, total: trial.metered_posts }
            )}
          </div>
        </div>
      )}
      {subscription?.cancelAt && !trialing && isGeneral && (
        <div className="flex items-center gap-[12px] rounded-[12px] border border-[#FFAC30]/30 bg-[#FFAC30]/10 px-[16px] py-[12px] text-[14px]">
          <div className="w-[8px] h-[8px] rounded-full bg-[#FFAC30] shrink-0" />
          <div>
            {t(
              'your_subscription_will_be_canceled_at',
              'Your subscription will be canceled at'
            )}{' '}
            <bdi className="font-[600]">
              {fromUtc(subscription.cancelAt).format('D MMM YYYY')}
            </bdi>
            {'. '}
            {t(
              'you_will_never_be_charged_again',
              'You will never be charged again'
            )}
          </div>
        </div>
      )}
      <div
        className={clsx(
          'grid gap-[16px] tablet:grid-cols-2 mobile:!grid-cols-1',
          plans.length > 4 ? 'grid-cols-5' : 'grid-cols-4'
        )}
      >
        {plans.map((name) => {
          const action = planAction(name);
          return (
            <PlanCard
              key={name}
              name={name}
              price={
                yearly ? pricing[name].year_price : pricing[name].month_price
              }
              yearly={yearly}
              current={currentPackage === name}
              action={{
                ...action,
                onClick: () => {
                  setClicked(name);
                  action.onClick?.();
                },
              }}
              loading={loading && clicked === name}
              disabled={!!action.disabled || loading}
              note={
                canTry && name !== 'FREE' ? (
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      setClicked(name);
                      moveToCheckout(name as 'STANDARD' | 'PRO')();
                    }}
                    className="underline hover:opacity-80"
                  >
                    {t('billing_purchase', 'Purchase')}
                  </button>
                ) : (
                  !!subscription &&
                  !trialing &&
                  currentPackage !== name &&
                  name !== 'FREE' && (
                    <Prorate
                      period={yearly ? 'YEARLY' : 'MONTHLY'}
                      pack={name as 'STANDARD' | 'PRO'}
                    />
                  )
                )
              }
            />
          );
        })}
      </div>
      <PostsPack />
      {!!subscription?.id && !trialing && (
        <BillingCycle
          tier={sub?.subscriptionTier || subscription.subscriptionTier}
          canceled={!!subscription.cancelAt}
        />
      )}
      {!!subscription?.id && (
        <div className="flex items-center gap-[16px] rounded-[12px] border border-newTableBorder bg-newBgColorInner shadow-previewShadow px-[24px] py-[20px] mobile:flex-col mobile:items-stretch mobile:p-[16px]">
          <div className="w-[48px] h-[48px] rounded-full bg-btnSimple text-btnText flex items-center justify-center shrink-0 mobile:hidden">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              width="24"
              height="24"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <rect x="2" y="5" width="20" height="14" rx="2" />
              <path d="M2 10h20M6 15h4" />
            </svg>
          </div>
          <div className="flex-1 flex flex-col gap-[4px]">
            <div className="text-[16px] font-[600]">
              {t('billing_payment_method', 'Payment method')}
            </div>
            <div className="text-[14px] text-textItemBlur">
              {t(
                'billing_payment_method_description',
                'Update your card, billing address and tax details in the secure billing portal'
              )}
            </div>
          </div>
          <div className="flex items-center gap-[8px] mobile:flex-col-reverse mobile:items-stretch">
            {isGeneral && !subscription?.cancelAt && (
              <button
                type="button"
                disabled={loading}
                onClick={() => {
                  setClicked('CANCEL');
                  moveToCheckout('FREE')();
                }}
                className="h-[44px] px-[16px] rounded-[8px] border border-red-500/40 text-red-500 text-[14px] font-[500] flex items-center justify-center hover:bg-red-500/10 transition-colors disabled:opacity-50"
              >
                {loading && clicked === 'CANCEL' ? (
                  <ReactLoading
                    type="spin"
                    color="currentColor"
                    width={18}
                    height={18}
                  />
                ) : (
                  t('cancel_subscription_1', 'Cancel subscription')
                )}
              </button>
            )}
            <button
              type="button"
              onClick={updatePayment}
              className="h-[44px] px-[16px] rounded-[8px] bg-btnSimple text-btnText text-[14px] font-[500] hover:opacity-80 transition-opacity"
            >
              {t('billing_update_payment_method', 'Update payment method')}
            </button>
            {user?.isTrailing && !subscription?.cancelAt && (
              <button
                type="button"
                onClick={finishTrialNow}
                className="h-[44px] px-[16px] rounded-[8px] bg-btnSimple text-btnText text-[14px] font-[500] hover:opacity-80 transition-opacity"
              >
                {t('finish_trial_charge_me_now', 'End trial and pay now')}
              </button>
            )}
          </div>
        </div>
      )}
      <WithdrawalComponent />
      {!!subscription?.id && <BillingHistory />}
      <FAQComponent />
      <div className="flex justify-center mt-[20px]">
        <LogoutComponent />
      </div>
    </div>
  );
};
