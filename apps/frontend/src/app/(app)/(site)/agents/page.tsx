import { getTitle } from '@gitroom/react/translation/get.translation.service.backend';
import { redirect } from 'next/navigation';

export const generateMetadata = () => getTitle('agents', 'Agents');

export default async function Page() {
  return redirect('/agents/new');
}
