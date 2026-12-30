import React, { FC, useCallback, useState } from 'react';
import useSWR, { useSWRConfig } from 'swr';
import { Button } from '@gitroom/react/form/button';
import { Input } from '@gitroom/react/form/input';
import i18next from '@gitroom/react/translation/i18next';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { pricing } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/pricing';
import { useUser } from '@gitroom/frontend/components/layout/user.context';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { fromUtc } from '@gitroom/frontend/components/layout/set.timezone';

type Withdrawal = {
  id: string;
  tier?: string;
  posts?: number;
  paid: number;
  refund: number;
  boughtAt: number;
  until: number;
};

const useWithdrawals = () => {
  const fetch = useFetch();
  return useSWR<Withdrawal[]>('/billing/withdrawals', async () => {
    const response = await fetch('/billing/withdrawals');
    if (!response.ok) {
      throw new Error('Failed to load withdrawals');
    }
    return response.json();
  });
};

const useContractName = () => {
  const t = useT();
  return useCallback(
    ({ tier, posts }: Withdrawal) =>
      tier
        ? t('billing_withdraw_plan', '{{plan}} plan', {
            plan: pricing[tier].name,
          })
        : t('billing_withdraw_pack', 'Pack of posts on X, {{total}} not used', {
            total: posts,
          }),
    [t]
  );
};

const WithdrawalForm: FC<{ withdrawal: Withdrawal }> = ({ withdrawal }) => {
  const t = useT();
  const fetch = useFetch();
  const user = useUser();
  const modals = useModals();
  const toaster = useToaster();
  const { mutate } = useSWRConfig();
  const contractName = useContractName();
  const [name, setName] = useState(
    [user?.name, user?.lastName].filter(Boolean).join(' ')
  );
  const [email, setEmail] = useState(user?.email || '');
  const [loading, setLoading] = useState(false);

  const confirm = useCallback(async () => {
    setLoading(true);
    const response = await fetch('/billing/withdraw', {
      method: 'POST',
      body: JSON.stringify({
        id: withdrawal.id,
        name,
        email,
        language: i18next.resolvedLanguage,
      }),
    });
    setLoading(false);
    if (!response.ok) {
      toaster.show(
        t(
          'billing_withdraw_failed',
          'We could not register your withdrawal. Check your name and email and try again.'
        ),
        'warning'
      );
      return;
    }
    modals.closeCurrent();
    toaster.show(
      t(
        'billing_withdraw_done',
        'We received your withdrawal. The receipt is on its way to your email.'
      )
    );
    mutate('/billing/withdrawals');
    mutate('/billing/metered-posts');
    mutate('/billing/invoices');
    mutate('/user/subscription');
    mutate('/user/self');
  }, [fetch, withdrawal.id, name, email, modals, toaster, t, mutate]);

  return (
    <div className="flex flex-col gap-[12px] max-w-[560px]">
      <div>
        <div className="font-[600]">{contractName(withdrawal)}</div>
        <div className="text-[14px]">
          {t('billing_withdraw_bought', 'Bought on')}{' '}
          <bdi>{fromUtc(withdrawal.boughtAt * 1000).format('D MMM, YYYY')}</bdi>
        </div>
      </div>
      <div>
        {t(
          'billing_withdraw_effect',
          'The contract ends now and we refund {{refund}} € with the same means of payment, within 14 days at the latest.',
          { refund: withdrawal.refund.toFixed(2) }
        )}
      </div>
      <Input
        label={t('billing_withdraw_name', 'Your name')}
        name="name"
        disableForm={true}
        removeError={true}
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <Input
        label={t('billing_withdraw_email', 'Email for the receipt')}
        name="email"
        type="email"
        disableForm={true}
        removeError={true}
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <Button
        className={!name.trim() || !email.trim() ? 'opacity-50' : ''}
        disabled={!name.trim() || !email.trim() || loading}
        loading={loading}
        onClick={confirm}
      >
        {t('billing_withdraw_confirm', 'Confirm withdrawal')}
      </Button>
    </div>
  );
};

// The function a consumer needs to withdraw online (Italian Consumer Code, art.
// 54-bis): it stays here for the 14 days after every purchase
export const WithdrawalComponent: FC = () => {
  const t = useT();
  const modals = useModals();
  const contractName = useContractName();
  const { data } = useWithdrawals();

  const open = useCallback(
    (withdrawal: Withdrawal) => () => {
      modals.openModal({
        title: t('billing_withdraw_title', 'Withdraw from the contract'),
        withCloseButton: true,
        classNames: {
          modal: 'bg-transparent text-textColor',
        },
        children: <WithdrawalForm withdrawal={withdrawal} />,
      });
    },
    [t, modals]
  );

  return (
    <>
      {(data || []).map((withdrawal) => (
        <div
          key={withdrawal.id}
          className="flex items-center gap-[16px] rounded-[12px] border border-newTableBorder bg-newBgColorInner shadow-previewShadow px-[24px] py-[20px] mobile:flex-col mobile:items-stretch mobile:p-[16px]"
        >
          <div className="flex-1 flex flex-col gap-[4px]">
            <div className="text-[16px] font-[600]">
              {t('billing_withdraw_right', 'Right of withdrawal')}
              {': '}
              {contractName(withdrawal)}
            </div>
            <div className="text-[14px] text-textItemBlur">
              {t(
                'billing_withdraw_description',
                'If you bought as a consumer you can withdraw without giving a reason until'
              )}{' '}
              <bdi className="font-[600] text-newTextColor">
                {fromUtc(withdrawal.until * 1000).format('D MMM, YYYY')}
              </bdi>
            </div>
          </div>
          <button
            type="button"
            onClick={open(withdrawal)}
            className="h-[44px] px-[16px] rounded-[8px] bg-btnSimple text-btnText text-[14px] font-[500] hover:opacity-80 transition-opacity"
          >
            {t('billing_withdraw_here', 'Withdraw from contract here')}
          </button>
        </div>
      ))}
    </>
  );
};
