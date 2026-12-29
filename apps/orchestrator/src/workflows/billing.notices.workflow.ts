import { continueAsNew, proxyActivities, sleep } from '@temporalio/workflow';
import { BillingActivity } from '@gitroom/orchestrator/activities/billing.activity';

const { sendBillingNotices } = proxyActivities<BillingActivity>({
  startToCloseTimeout: '1 hour',
  retry: {
    maximumAttempts: 3,
    backoffCoefficient: 1,
    initialInterval: '10 minutes',
  },
});

export async function billingNoticesWorkflow() {
  try {
    await sendBillingNotices();
  } catch (err) {}

  await sleep('1 day');
  return await continueAsNew<typeof billingNoticesWorkflow>();
}
