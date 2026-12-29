import React, { FC, useCallback, useState } from 'react';
import { Button } from '@gitroom/react/form/button';
import { Checkbox } from '@gitroom/react/form/checkbox';
import i18next from '@gitroom/react/translation/i18next';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

export type PurchaseConsent = {
  startNow: 'yes';
  language?: string;
};

const PurchaseDialog: FC<{
  description: string;
  confirm: string;
  resolve: (consent: PurchaseConsent) => void;
}> = ({ description, confirm, resolve }) => {
  const [startNow, setStartNow] = useState(false);
  const { termsUrl } = useVariables();
  const t = useT();

  return (
    <div className="flex flex-col gap-[20px] max-w-[560px]">
      <div>{description}</div>
      <Checkbox
        disableForm={true}
        variant="hollow"
        checked={startNow}
        onChange={(e) => setStartNow(e.target.value)}
        label={t(
          'billing_start_now',
          'I ask to start the service at once. If I bought as a consumer I can still withdraw within 14 days, and I pay only for the part I have used. If the service has been fully provided by then, I can no longer withdraw.'
        )}
      />
      {!!termsUrl && (
        <a href={termsUrl} target="_blank" className="underline text-[14px]">
          {t('terms_of_service', 'Terms of Service')}
        </a>
      )}
      <Button
        disabled={!startNow}
        className={!startNow ? 'opacity-50' : ''}
        onClick={() =>
          resolve({ startNow: 'yes', language: i18next.resolvedLanguage })
        }
      >
        {confirm}
      </Button>
    </div>
  );
};

// Asked before every payment: without the request to start at once, nothing can
// be held back from a customer who withdraws
export const usePurchaseDialog = () => {
  const modals = useModals();

  return useCallback(
    (title: string, description: string, confirm: string) =>
      new Promise<PurchaseConsent | false>((res) => {
        modals.openModal({
          title,
          withCloseButton: true,
          onClose: () => res(false),
          classNames: {
            modal: 'bg-transparent text-textColor',
          },
          children: (
            <PurchaseDialog
              description={description}
              confirm={confirm}
              resolve={(consent) => {
                res(consent);
                modals.closeCurrent();
              }}
            />
          ),
        });
      }),
    [modals]
  );
};
