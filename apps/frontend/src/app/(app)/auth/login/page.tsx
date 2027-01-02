import { internalFetch } from '@gitroom/helpers/utils/internal.fetch';
export const dynamic = 'force-dynamic';
import { Login } from '@gitroom/frontend/components/auth/login';
import { getTitle } from '@gitroom/react/translation/get.translation.service.backend';
export const generateMetadata = () => getTitle('sign_in', 'Sign In');
export default async function Auth() {
  // Without an answer the page still opens, only without the link to register
  const canRegister =
    process.env.DISABLE_REGISTRATION !== 'true' ||
    (await internalFetch('/auth/can-register')
      .then((response) => response.json())
      .then(({ register }) => register)
      .catch(() => false));
  return <Login canRegister={canRegister} />;
}
