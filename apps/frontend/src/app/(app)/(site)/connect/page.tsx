export const dynamic = 'force-dynamic';
import { ConnectComponent } from '@gitroom/frontend/components/launches/connect.component';
import { getTitle } from '@gitroom/react/translation/get.translation.service.backend';
export const generateMetadata = () =>
  getTitle('connect_social_account', 'Connect a social account');
export default async function Index() {
  return <ConnectComponent />;
}
