'use client';

import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { usePathname, useSearchParams } from 'next/navigation';
import useSWR from 'swr';

type Brand = { id: string; data: { name: string; channelIds: string[] } };

export function useBrandScope() {
  const params = useSearchParams();
  const path = usePathname();
  const scope =
    path === '/analytics' ? params.get('brands') : params.get('brand');
  const { data: brands, error } = useSWR(
    scope !== null ? ['editor-brands', scope] : null,
    async () => {
      const state = await window.fetch('/hub/api/state');
      if (!state.ok) throw new Error('Brand non disponibile.');
      const ids = new Set(scope!.split(','));
      const { brands }: { brands: Brand[] } = await state.json();
      const selected = brands.filter((b) => ids.has(b.id));
      if (selected.length !== ids.size)
        throw new Error('Brand non disponibile.');
      return selected;
    },
    { revalidateOnFocus: false, shouldRetryOnError: false }
  );
  return { scope, brands, error };
}

export const useIntegrationList = () => {
  const fetch = useFetch();
  const { scope, brands, error } = useBrandScope();
  const pending = scope !== null && !brands;
  const list = useSWR(
    pending
      ? null
      : brands
      ? ['/integrations/list', scope, brands]
      : '/integrations/list',
    async () => {
      const response = await fetch('/integrations/list');
      if (!response.ok) throw new Error('Canali non disponibili.');
      const { integrations } = await response.json();
      if (!brands) return integrations;
      const allowed = new Set(brands.flatMap((b) => b.data.channelIds));
      return integrations.filter((channel: { id: string }) =>
        allowed.has(channel.id)
      );
    },
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      revalidateIfStale: false,
      revalidateOnMount: true,
      fallbackData: [],
    }
  );
  return {
    data: list.data,
    mutate: list.mutate,
    isLoading: !error && (pending || list.isLoading),
    error: error || list.error,
  };
};
