const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const root = path.resolve(__dirname, '../../apps/orchestrator/dist/apps/orchestrator/src');
const { AppModule } = require(path.join(root, 'app.module.js'));
const { bindActivities, workerQueues } = require(path.join(root, 'temporal.worker.js'));

test('the compiled worker binds published activity names and excludes private helpers', () => {
  const providers = Reflect.getMetadata('providers', AppModule);
  const instances = providers.filter(p => typeof p === 'function').map(p => Object.create(p.prototype));
  const activities = bindActivities(instances);
  for (const name of [
    'postSocial', 'postSocialPending', 'postComment', 'checkPostStatus', 'finalizePost',
    'refreshToken', 'refreshTokenWithCause', 'getIntegrationsById', 'encryptStoredTokens',
    'sendEmail', 'submitMediaProcessing', 'sendBillingNotices', 'generateVideo',
    'autoPost', 'finishClipping',
  ]) assert.equal(typeof activities[name], 'function', name);
  assert.equal(activities.postSocialInternal, undefined);
  assert.throws(() => bindActivities([...instances, instances[0]]), /Duplicate Temporal activity/);
});

test('one workflow queue, per-provider concurrency and both email limits survive registration', (t) => {
  const saved = { ...process.env };
  t.after(() => {
    for (const key of ['EXCLUDE_QUEUE', 'WORKER_CONCURRENCY_DIVIDER']) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
  });
  process.env.EXCLUDE_QUEUE = 'reddit, x';
  process.env.WORKER_CONCURRENCY_DIVIDER = '2';
  const queues = workerQueues('workflows');
  const byName = new Map(queues.map(q => [q.taskQueue, q]));
  assert.equal(queues.length, byName.size);
  assert.deepEqual(queues.filter(q => q.workflowsPath).map(q => q.taskQueue), ['main']);
  assert.ok(!byName.has('reddit') && !byName.has('x'));
  assert.equal(byName.get('telegram').maxConcurrentActivityTaskExecutions, 1);
  assert.equal(byName.get('main').maxHeartbeatThrottleInterval, '15s');
  assert.equal(byName.get('email').maxTaskQueueActivitiesPerSecond, 3);
  assert.equal(byName.get('email-bulk').maxTaskQueueActivitiesPerSecond, 2);
});
