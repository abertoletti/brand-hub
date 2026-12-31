import { notFound } from 'next/navigation';
import { BrandComposer } from '@gitroom/frontend/components/new-launch/brand-composer';
import { getTitle } from '@gitroom/react/translation/get.translation.service.backend';

export const dynamic = 'force-dynamic';
export const generateMetadata = () => getTitle('compose_post', 'Compose post');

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
