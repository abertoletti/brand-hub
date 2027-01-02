'use client';

import { FC } from 'react';
import { usePathname } from 'next/navigation';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

// Only shown by an installation that publishes both documents
export const LegalLinksComponent: FC = () => {
  const t = useT();
  const pathname = usePathname();
  const { termsUrl, privacyUrl } = useVariables();
  if (!termsUrl || !privacyUrl) {
    return null;
  }

  return (
    <p className="mt-6 text-center text-sm">
      {pathname === '/auth' && (
        <>
          {t(
            'by_registering_you_agree_to_our',
            'By registering you agree to our'
          )}
          &nbsp;
        </>
      )}
      <a href={termsUrl} target="_blank" className="underline">
        {t('terms_of_service', 'Terms of Service')}
      </a>
      &nbsp;·&nbsp;
      <a href={privacyUrl} target="_blank" className="underline">
        {t('privacy_policy', 'Privacy Policy')}
      </a>
    </p>
  );
};
