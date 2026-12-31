import { getTitle } from '@gitroom/react/translation/get.translation.service.backend';
import { Agent } from '@gitroom/frontend/components/agents/agent';
export const generateMetadata = () => getTitle('agents', 'Agents');
export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <Agent>{children}</Agent>;
}
