import { getTitle } from '@gitroom/react/translation/get.translation.service.backend';
import { Agent } from '@gitroom/frontend/components/agents/agent';
import { AgentChat } from '@gitroom/frontend/components/agents/agent.chat';
export const generateMetadata = () => getTitle('agents', 'Agents');
export default async function Page() {
  return (
    <AgentChat />
  );
}
