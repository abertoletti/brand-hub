
export const dynamic = 'force-dynamic';
import { ReactNode } from 'react';
import loadDynamic from 'next/dynamic';
import { AttributionComponent } from '@gitroom/frontend/components/auth/attribution.component';
import { LegalLinksComponent } from '@gitroom/frontend/components/auth/legal.links.component';
import { LogoTextComponent } from '@gitroom/frontend/components/ui/logo-text.component';
import { MantineWrapper } from '@gitroom/react/helpers/mantine.wrapper';
import { Toaster } from '@gitroom/react/toaster/toaster';
const ReturnUrlComponent = loadDynamic(() => import('./return.url.component'));
export default async function AuthLayout({
  children,
}: {
  children: ReactNode;
}) {

  return (
    <MantineWrapper>
      <Toaster />
      <div className="brand-hub-auth">
        {/*<style>{`html, body {overflow-x: hidden;}`}</style>*/}
        <ReturnUrlComponent />
        <AttributionComponent />
        <div className="brand-hub-auth-card">
          <div className="brand-hub-auth-content">
            <LogoTextComponent />
            <div className="flex">{children}</div>
            <LegalLinksComponent />
          </div>
        </div>
      </div>
    </MantineWrapper>
  );
}
