export const dynamic = 'force-dynamic';
import { getTitle } from '@gitroom/react/translation/get.translation.service.backend';
import { Activate } from '@gitroom/frontend/components/auth/activate';
import { isGeneralServerSide } from '@gitroom/helpers/utils/is.general.server.side';
export const generateMetadata = () => getTitle('activate_your_account', 'Activate your account');
export default async function Auth() {
  return <Activate />;
}
