'use client';

import { useVariables } from '@gitroom/react/helpers/variable.context';
import { Analytics as DubAnalyticsIn } from '@dub/analytics/react';
import { getCookie } from 'react-use-cookie';

export const DubAnalytics = () => {
  const { dubReferDomain } = useVariables();
  if (!dubReferDomain) return null;
  return (
    <DubAnalyticsIn
      domainsConfig={{
        refer: dubReferDomain,
      }}
    />
  );
};

export const useDubClickId = () => {
  const { dubReferDomain } = useVariables();
  if (!dubReferDomain) return undefined;

  const dubCookie = getCookie('dub_partner_data', '{}');
  return JSON.parse(dubCookie)?.clickId || undefined;
};
