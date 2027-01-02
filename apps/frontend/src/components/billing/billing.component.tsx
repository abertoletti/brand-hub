'use client';

import { useCallback, useEffect, useRef } from 'react';
import useSWR, { useSWRConfig } from 'swr';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { MainBillingComponent } from './main.billing.component';
export const BillingComponent = () => {
  const fetch = useFetch();
  const { mutate } = useSWRConfig();
  const load = useCallback(async (path: string) => {
    return await (await fetch(path)).json();
  }, [fetch]);
  const { isLoading: isLoadingTier, data: tiers } = useSWR(
    '/user/subscription/tiers',
    load
  );
  const { isLoading: isLoadingSubscription, data: subscription } = useSWR(
    '/user/subscription',
    load
  );
  // a payment whose webhook was lost is picked up here
  const synced = useRef(false);
  useEffect(() => {
    if (synced.current) return;
    synced.current = true;
    (async () => {
      try {
        await fetch('/billing/sync', {
          method: 'POST',
          body: JSON.stringify({ provider: 'stripe' }),
        });
        mutate('/user/self');
        mutate('/user/subscription');
        mutate('/billing/metered-posts');
      } catch (err) {}
    })();
  }, [fetch, mutate]);
  if (isLoadingSubscription || isLoadingTier) {
    return <LoadingComponent />;
  }
  return <MainBillingComponent sub={subscription?.subscription} />;
};
