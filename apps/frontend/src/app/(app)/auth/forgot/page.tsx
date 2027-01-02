export const dynamic = 'force-dynamic';
import { Forgot } from '@gitroom/frontend/components/auth/forgot';
import { getTitle } from '@gitroom/react/translation/get.translation.service.backend';
import { isGeneralServerSide } from '@gitroom/helpers/utils/is.general.server.side';
export const generateMetadata = () => getTitle('forgot_password', 'Forgot password');
export default async function Auth() {
  return <Forgot />;
}
