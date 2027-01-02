import React, { FC, useEffect, useRef } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ModalWrapperComponent } from '@gitroom/frontend/components/new-launch/modal.wrapper.component';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { Button } from '@gitroom/react/form/button';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

export const PreConditionComponentModal: FC = () => {
  const modal = useModals();
  const router = useRouter();
  const t = useT();
  return (
    <div className="flex flex-col gap-[16px]">
      <div className="whitespace-pre-line">
        {t(
          'channel_connected_to_another_account',
          'This social channel was previously connected to another Brand Folio account.\nTo connect it during your trial, you can end the trial now: your subscription starts today and the first payment is charged.\n\nOnly an admin or the super admin of the organization can end the trial and pay.'
        )}
      </div>
      <div className="flex gap-[2px] justify-center">
        <Button
          onClick={() => {
            modal.closeAll();
            router.push('/billing?finishTrial=true');
          }}
        >
          {t('end_trial_and_pay_now', 'End trial and pay now')}
        </Button>
        <Button onClick={modal.closeCurrent} secondary={true}>
          {t('cancel', 'Cancel')}
        </Button>
      </div>
    </div>
  );
};
export const PreConditionComponent: FC = () => {
  const modal = useModals();
  const precondition = useSearchParams().get('precondition');
  const shown = useRef<string | null>(null);
  const t = useT();
  useEffect(() => {
    if (shown.current === precondition) return;
    shown.current = precondition;
    if (precondition) {
      modal.openModal({
        title: t('suspicious_activity_detected', 'Suspicious activity detected'),
        withCloseButton: true,
        classNames: {
          modal: 'text-textColor',
        },
        children: <PreConditionComponentModal />,
      });
    }
  }, [modal, precondition, t]);
  return null;
};
