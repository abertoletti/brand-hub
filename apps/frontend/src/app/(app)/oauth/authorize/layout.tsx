import { getTitle } from '@gitroom/react/translation/get.translation.service.backend';
import { ReactNode } from 'react';

export const generateMetadata = () => getTitle('authorize_application', 'Authorize application');

export default async function OAuthLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <div className="brand-hub-oauth flex flex-1 min-h-screen w-full">
      {children}
    </div>
  );
}
