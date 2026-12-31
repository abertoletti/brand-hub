import { ReactNode } from 'react';
import { MantineWrapper } from '@gitroom/react/helpers/mantine.wrapper';

export default async function IntegrationLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <MantineWrapper>
      <div className="brand-hub-oauth flex flex-1 min-h-screen w-full">
        {children}
      </div>
    </MantineWrapper>
  );
}
