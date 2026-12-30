'use client';

import SafeImage from '@gitroom/react/helpers/safe.image';
import { FC, useCallback, useEffect, useRef, useState } from 'react';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { timer } from '@gitroom/helpers/utils/timer';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { Button } from '@gitroom/react/form/button';
import copy from 'copy-to-clipboard';
import Loading from '@gitroom/frontend/components/layout/loading';
export const FarcasterApproval: FC<{
  login: (code: string) => void;
  onFail: () => void;
}> = (props) => {
  const { login, onFail } = props;
  const fetch = useFetch();
  const toaster = useToaster();
  const t = useT();
  const callbacks = useRef({ login, onFail, t, toaster });
  useEffect(() => {
    callbacks.current = { login, onFail, t, toaster };
  }, [login, onFail, t, toaster]);
  const [approvalUrl, setApprovalUrl] = useState('');
  const [qrCode, setQrCode] = useState('');

  const copyLink = useCallback(() => {
    copy(approvalUrl);
    toaster.show(
      t('link_copied_to_clipboard', 'Link copied to clipboard'),
      'success'
    );
  }, [approvalUrl, toaster, t]);

  useEffect(() => {
    // Changing a callback must not create another signer.
    const request = new AbortController();
    const { signal } = request;
    const fail = (message?: string) => {
      if (signal.aborted) return;
      const { t, toaster, onFail } = callbacks.current;
      toaster.show(
        message ||
          t(
            'farcaster_signer_failed',
            'Failed to start the Farcaster connection'
          ),
        'warning'
      );
      onFail();
    };
    async function poll(signerUuid: string) {
      const url =
        '/auth/farcaster/signer?signerUuid=' + encodeURIComponent(signerUuid);
      const started = Date.now();
      while (!signal.aborted) {
        const data = await fetch(url, { signal })
          .then((response) => response.json())
          .catch((): { status?: string; code?: string } => ({}));
        if (signal.aborted) return;
        const { login, t } = callbacks.current;
        if (data.status === 'approved') return login(data.code);
        if (data.status === 'revoked') {
          return fail(
            t(
              'farcaster_signer_revoked',
              'The Farcaster approval was revoked, please try again'
            )
          );
        }
        if (Date.now() - started > 10 * 60 * 1000) {
          return fail(
            t(
              'farcaster_approval_timeout',
              'Farcaster approval timed out, please try again'
            )
          );
        }
        await timer(2000);
      }
    }

    fetch('/auth/farcaster/signer', { method: 'POST', signal })
      .then((response) => response.json())
      .then((data) => {
        if (signal.aborted) return;
        if (!data.approvalUrl) return fail(data.error);
        setApprovalUrl(data.approvalUrl);
        setQrCode(data.qrCode);
        return poll(data.signerUuid);
      })
      .catch(() => fail());
    return () => request.abort();
  }, [fetch]);

  if (!approvalUrl) {
    return (
      <div className="flex justify-center py-[20px]">
        <Loading width={40} height={40} />
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-[12px] py-[20px] text-center">
      <SafeImage
        width={200}
        height={200}
        src={qrCode}
        alt="Farcaster QR code"
        className="w-[200px] h-[200px] rounded-[8px] bg-white"
      />
      <div className="max-w-[400px]">
        {t(
          'farcaster_scan_instructions',
          'Scan the QR code with your phone, or copy the link and open it on your phone, then approve Brand Folio in the Farcaster app.'
        )}
      </div>
      <Button onClick={copyLink}>
        {t('farcaster_copy_link', 'Copy Farcaster link')}
      </Button>
      <div className="flex items-center gap-[8px] text-sm opacity-70">
        <Loading width={20} height={20} />
        {t('farcaster_waiting_for_approval', 'Waiting for your approval...')}
      </div>
    </div>
  );
};
