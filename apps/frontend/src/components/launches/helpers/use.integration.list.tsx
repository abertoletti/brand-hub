'use client';

import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { useCallback } from 'react';
import { useSearchParams } from 'next/navigation';
import useSWR from 'swr';

export const useIntegrationList = () => {
  const fetch = useFetch();

  const brand = useSearchParams().get('brand');
  const load = useCallback(async () => {
    const response = await fetch('/integrations/list');
    if (!response.ok) throw new Error('Canali non disponibili.');
    const { integrations } = await response.json();
    if (!brand) return integrations;
    const state = await window.fetch('/hub/api/state');
    if (!state.ok) throw new Error('Brand non disponibile.');
    const owner = (await state.json()).brands.find(
      (b: { id: string }) => b.id === brand
    );
    if (!owner) throw new Error('Brand non disponibile.');
    return integrations.filter((channel: { id: string }) =>
      owner.data.channelIds.includes(channel.id)
    );
  }, [brand]);

  return useSWR(
    brand ? '/integrations/list?brand=' + brand : '/integrations/list',
    load,
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      revalidateIfStale: false,
      revalidateOnMount: true,
      refreshWhenHidden: false,
      refreshWhenOffline: false,
      fallbackData: [],
    }
  );
};
