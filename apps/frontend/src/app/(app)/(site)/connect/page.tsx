export const dynamic = 'force-dynamic';
import { ConnectComponent } from '@gitroom/frontend/components/launches/connect.component';
import { Metadata } from 'next';
export const metadata: Metadata = {
  title: 'Brand Folio — Collega un account social',
  description: '',
};
export default async function Index() {
  return <ConnectComponent />;
}
