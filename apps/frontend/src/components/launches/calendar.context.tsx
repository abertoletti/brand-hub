export interface Integrations {
  name: string;
  originalName?: string;
  id: string;
  internalId?: string;
  disabled?: boolean;
  inBetweenSteps: boolean;
  refreshNeeded?: boolean;
  editor: 'none' | 'normal' | 'markdown' | 'html';
  stripLinks?: boolean;
  linkPosts?: number;
  display: string;
  identifier: string;
  type: string;
  picture: string;
  additionalSettings: string;
  time: {
    time: number;
  }[];
  customer?: {
    name?: string;
    id?: string;
  };
}
