export const dynamic = 'force-dynamic';
import { ForgotReturn } from '@gitroom/frontend/components/auth/forgot-return';
import { getTitle } from '@gitroom/react/translation/get.translation.service.backend';
import { isGeneralServerSide } from '@gitroom/helpers/utils/is.general.server.side';
export const generateMetadata = () => getTitle('forgot_password', 'Forgot password');
export default async function Auth(params: {
  params: Promise<{
    token: string;
  }>;
}) {
  return <ForgotReturn token={(await params.params).token} />;
}
