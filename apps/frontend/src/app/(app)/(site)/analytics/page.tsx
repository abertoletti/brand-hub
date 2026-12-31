export const dynamic = 'force-dynamic';
import { getTitle } from '@gitroom/react/translation/get.translation.service.backend';
import { PlatformAnalytics } from '@gitroom/frontend/components/platform-analytics/platform.analytics';
import { isGeneralServerSide } from '@gitroom/helpers/utils/is.general.server.side';
export const generateMetadata = () => getTitle('analytics', 'Analytics');
export default async function Index() {
  return <PlatformAnalytics />;
}
