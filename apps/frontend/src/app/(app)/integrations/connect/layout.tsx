import { getTitle } from '@gitroom/react/translation/get.translation.service.backend';
import { ReactNode } from 'react';

export const generateMetadata = () => getTitle('connect_a_channel', 'Connect a channel');

export default async function ConnectLinkLayout({
  children,
}: {
  children: ReactNode;
}) {
  // w-full: the page can be taller than a small window, and w-screen then adds
  // a horizontal scrollbar next to the vertical one
  return (
    <div className="brand-hub-oauth flex flex-1 min-h-screen w-full">
      {children}
    </div>
  );
}
