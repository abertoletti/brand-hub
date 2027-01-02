import { FC, ReactNode, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Loading from '@gitroom/frontend/components/layout/loading';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { timer } from '@gitroom/helpers/utils/timer';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useDecisionModal } from '@gitroom/frontend/components/layout/new-modal';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
export const CheckPayment: FC<{
  check: string;
  mutate: () => void;
  children: ReactNode;
}> = (props) => {
  if (!props.check) {
    return <>{props.children}</>;
  }
  return <CheckPaymentInner key={props.check} {...props} />;
};

export const CheckPaymentInner: FC<{
  check: string;
  mutate: () => void;
  children: ReactNode;
}> = (props) => {
  const [showLoader, setShowLoader] = useState(true);
  const fetch = useFetch();
  const toaster = useToaster();
  const modal = useDecisionModal();
  const t = useT();

  useEffect(() => {
    if (showLoader) {
      document.querySelector('body')?.classList.add('overflow-hidden');
      Array.from(document.querySelectorAll('.blurMe') || []).map((p) =>
        p.classList.add('blur-xs', 'pointer-events-none')
      );
    } else {
      document.querySelector('body')?.classList.remove('overflow-hidden');
      Array.from(document.querySelectorAll('.blurMe') || []).map((p) =>
        p.classList.remove('blur-xs', 'pointer-events-none')
      );
    }
  }, [showLoader]);

  const { check, mutate } = props;
  const callbacks = useRef({ modal, mutate, t });
  useEffect(() => {
    callbacks.current = { modal, mutate, t };
  }, [modal, mutate, t]);
  useEffect(() => {
    let active = true;
    async function checkSubscription() {
      while (active) {
        const response = await fetch('/billing/check/' + check);
        if (!active) return;
        // the plan is already paid: a failed answer is asked again
        if (!response.ok) {
          await timer(5000);
          continue;
        }
        const { status } = await response.json();
        if (!active) return;
        if (status === 0) {
          await timer(1000);
          continue;
        }
        if (status === 1) {
          const { modal, t } = callbacks.current;
          modal.open({
            title: t('invalid_payment', 'Invalid Payment'),
            onlyApprove: true,
            approveLabel: t('ok', 'OK'),
            description: t(
              'could_not_validate_payment_method',
              'We could not validate your payment method, please try again'
            ),
          });
          setShowLoader(false);
        } else if (status === 2) {
          setShowLoader(false);
          callbacks.current.mutate();
        }
        return;
      }
    }
    void checkSubscription();
    return () => {
      active = false;
    };
  }, [check, fetch]);
  if (showLoader) {
    return (
      <div className="fixed bg-black/40 w-full h-full flex justify-center items-center z-[400]">
        <div>
          <Loading type="spin" height={250} width={250} />
        </div>
      </div>
    );
  }
  return props.children;
};

export const ChannelsAfterPayment: FC<{
  // undefined while they are loading
  integrations?: { disabled: boolean }[];
}> = ({ integrations }) => {
  const check = useSearchParams().get('check');
  const fetch = useFetch();
  const modal = useDecisionModal();
  const t = useT();
  const shown = useRef(false);

  useEffect(() => {
    if (!check || shown.current || !integrations) {
      return;
    }
    shown.current = true;
    (async () => {
      const { status } = await (await fetch('/billing/check/' + check)).json();
      if (status !== 2) {
        return;
      }
      if (!integrations.length) {
        modal.open({
          title: t('payment_confirmed', 'Your plan is active'),
          onlyApprove: true,
          approveLabel: t('ok', 'OK'),
          description: t(
            'payment_confirmed_description',
            'You can now connect the channels you want to post to.'
          ),
        });
        return;
      }
      if (integrations.some((p) => p.disabled)) {
        modal.open({
          title: t('channels_still_disabled', 'Your channels are disabled'),
          onlyApprove: true,
          approveLabel: t('ok', 'OK'),
          description: t(
            'channels_still_disabled_description',
            "Your plan doesn't cover all of your connected channels, so they stay disabled. Enable the ones you want from each channel's menu, up to your plan's limit, or upgrade your plan to enable all of them."
          ),
        });
        return;
      }
      modal.open({
        title: t('channels_enabled_again', 'Your channels are enabled'),
        onlyApprove: true,
        approveLabel: t('ok', 'OK'),
        description: t(
          'channels_enabled_again_description',
          'All of your connected channels were enabled again and are ready to publish.'
        ),
      });
    })();
  }, [check, fetch, integrations, modal, t]);

  return null;
};
