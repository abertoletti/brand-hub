import { ReactNode } from 'react';

export default async function IntegrationLayout({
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
