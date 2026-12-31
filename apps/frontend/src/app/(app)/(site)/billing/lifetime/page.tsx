import { LifetimeDeal } from '@gitroom/frontend/components/billing/lifetime.deal';
export const dynamic = 'force-dynamic';
import { getTitle } from '@gitroom/react/translation/get.translation.service.backend';
import { isGeneralServerSide } from '@gitroom/helpers/utils/is.general.server.side';
export const generateMetadata = () => getTitle('lifetime_deal', 'Lifetime deal');
export default async function Page() {
  return <LifetimeDeal />;
}
