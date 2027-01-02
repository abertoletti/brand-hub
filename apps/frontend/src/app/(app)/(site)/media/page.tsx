import { MediaLayoutComponent } from '@gitroom/frontend/components/new-layout/layout.media.component';
import { getTitle } from '@gitroom/react/translation/get.translation.service.backend';
import { isGeneralServerSide } from '@gitroom/helpers/utils/is.general.server.side';

export const generateMetadata = () => getTitle('media', 'Media');

export default async function Page() {
  return <MediaLayoutComponent />
}
