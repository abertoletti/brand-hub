'use client';

import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useAuthError } from '@gitroom/frontend/components/auth/use.auth.error';
export const AfterActivate = () => {
  const fetch = useFetch();
  const params = useParams();
  const [showLoader, setShowLoader] = useState(true);
  const [error, setError] = useState('');
  const run = useRef(false);
  const t = useT();
  const authError = useAuthError();

  const loadCode = useCallback(async () => {
    if (params.code) {
      const response = await fetch(`/auth/activate`, {
        method: 'POST',
        body: JSON.stringify({
          code: params.code,
        }),
        headers: {
          'Content-Type': 'application/json',
        },
      }).catch((): undefined => undefined);
      if (!response?.ok) {
        setError(await authError(response));
        setShowLoader(false);
        return;
      }
      if (response.headers.get('onboarding')) {
        return;
      }
      const { can } = await response.json();
      if (!can) {
        setShowLoader(false);
      }
    }
  }, [fetch, params.code, authError]);

  useEffect(() => {
    if (!run.current && params.code) {
      run.current = true;
      void loadCode();
    }
  }, [loadCode, params.code]);
  return (
    <>
      {showLoader ? (
        <LoadingComponent />
      ) : (
        <>
          {error ||
            t('user_already_activated', 'This user is already activated,')}
          <br />
          <Link href="/auth/login" className="underline">
            {t(
              'click_here_to_go_back_to_login',
              'Click here to go back to login'
            )}
          </Link>
        </>
      )}
    </>
  );
};
