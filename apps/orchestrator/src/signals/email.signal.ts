import { defineSignal } from '@temporalio/workflow';

export type Email = {
  message: string;
  title?: string;
  // the title when it goes out together with others
  summary?: string;
  type: 'success' | 'fail' | 'info';
};

export const emailSignal = defineSignal<[Email[]]>('email');
