'use client';

import { FC } from 'react';
import { fromUtc } from '@gitroom/frontend/components/layout/set.timezone';
import { isUSCitizen } from '@gitroom/frontend/components/launches/helpers/isuscitizen.utils';

export const RenderPreviewDate: FC<{ date: string }> = ({ date }) => {
  console.log(date);
  return (
    <>
      {fromUtc(date).format(
        isUSCitizen() ? 'MMMM D, YYYY h:mm A' : 'D MMMM YYYY, HH:mm'
      )}
    </>
  );
};
