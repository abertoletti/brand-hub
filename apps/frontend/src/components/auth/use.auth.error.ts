import { useCallback } from 'react';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

export const useAuthError = () => {
  const t = useT();

  return useCallback(
    // The app answers with a 400 and a sentence: a 429 comes from a limit of the
    // proxy or of the app, and with no answer at all there is no response to read
    async (response?: Response) => {
      if (
        response?.status === 400 &&
        !response.headers.get('content-type')?.includes('json')
      ) {
        return response.text();
      }
      if (response?.status === 429) {
        return t(
          'too_many_attempts',
          'Too many attempts. Try again later.'
        );
      }
      return t('error_occurred', 'An error occurred. Please try again.');
    },
    [t]
  );
};
