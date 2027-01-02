import { internalFetch } from '@gitroom/helpers/utils/internal.fetch';
export const dynamic = 'force-dynamic';
import { Register } from '@gitroom/frontend/components/auth/register';
import { getTitle } from '@gitroom/react/translation/get.translation.service.backend';
import { redirect } from 'next/navigation';
export const generateMetadata = () => getTitle('sign_up', 'Sign Up');
export default async function Auth(params: {searchParams: Promise<{provider: string}>}) {
  if (process.env.DISABLE_REGISTRATION === 'true') {
    const canRegister = (
      await (await internalFetch('/auth/can-register')).json()
    ).register;
    if (!canRegister && !(await params?.searchParams)?.provider) {
      return redirect('/auth/login');
    }
  }
  return <Register />;
}
