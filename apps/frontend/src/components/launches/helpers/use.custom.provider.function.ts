import { useIntegration } from '@gitroom/frontend/components/launches/helpers/use.integration';
import { useCallback, useEffect, useState } from 'react';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
export const useCustomProviderFunction = () => {
  const integrationId = useIntegration().integration?.id;
  const fetch = useFetch();
  const get = useCallback(
    async (funcName: string, customData?: any) => {
      const load = await fetch('/integrations/function', {
        method: 'POST',
        body: JSON.stringify({
          name: funcName,
          id: integrationId,
          data: customData,
        }),
      });
      if (load.status > 299 && load.status < 200) {
        throw new Error('Failed to fetch');
      }
      return load.json();
    },
    [fetch, integrationId]
  );
  return {
    get,
  };
};

// A changed account or parent selection invalidates the previous result.
export function useProviderOptions<T = any>(method: string, parentId?: string) {
  const { get } = useCustomProviderFunction();
  const [result, setResult] = useState<{
    get: typeof get;
    method: string;
    parentId?: string;
    items: T[];
  }>();
  useEffect(() => {
    let active = true;
    const update = (items: T[]) => {
      if (active) setResult({ get, method, parentId, items });
    };
    get(method, parentId ? { id: parentId } : undefined)
      .then((data) => update(Array.isArray(data) ? data : []))
      .catch(() => update([]));
    return () => {
      active = false;
    };
  }, [get, method, parentId]);

  return result?.get === get &&
    result.method === method &&
    result.parentId === parentId
    ? result.items
    : undefined;
}
