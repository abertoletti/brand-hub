import { notFound } from 'next/navigation';
import { BrandComposer } from '@gitroom/frontend/components/new-launch/brand-composer';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Componi post · Brand Folio' };

export default function ComposePage() {
  if (!process.env.BRAND_HUB_MODULE) notFound();
  return (
    <>
      <link
        rel="stylesheet"
        href="/hub/static/composer.css"
        precedence="default"
      />
      <BrandComposer />
    </>
  );
}
