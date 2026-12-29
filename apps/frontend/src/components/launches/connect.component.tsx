'use client';

import React, { useCallback } from 'react';
import useSWR from 'swr';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { AddProviderComponent } from '@gitroom/frontend/components/launches/add.provider.component';
import { HubspotInstalled } from '@gitroom/frontend/components/launches/hubspot.installed';
import { useIntegrationList } from '@gitroom/frontend/components/launches/helpers/use.integration.list';
import { ChannelsAfterPayment } from '@gitroom/frontend/components/layout/check.payment';
import { LoadingComponent } from '@gitroom/frontend/components/layout/loading';

const useProviders = () => {
  const fetch = useFetch();
  const load = useCallback(async (path: string) => {
    return (await fetch(path)).json();
  }, []);
  return useSWR('/integrations', load, {
    revalidateOnFocus: false,
    revalidateOnReconnect: false,
  });
};

// Every network with its own login. Google and Meta have a shared access in
// the Hub, and the Hub also lists the result. People also land here after a
// payment or after installing the HubSpot app.
export const ConnectComponent = () => {
  const { data, error } = useProviders();
  const { data: integrations, isLoading } = useIntegrationList();
  return (
    <div className="bg-newBgColorInner p-[20px] flex flex-1 flex-col gap-[20px]">
      <ChannelsAfterPayment integrations={isLoading ? undefined : integrations} />
      <HubspotInstalled />
      <a href="/hub/#connections" className="underline text-[14px]">
        ← Accessi social
      </a>
      {error ? (
        <div>Impossibile caricare i social. Ricarica la pagina.</div>
      ) : !data ? (
        <LoadingComponent />
      ) : (
        <div className="w-full max-w-[900px]">
          <AddProviderComponent invite={false} {...data} />
        </div>
      )}
    </div>
  );
};
