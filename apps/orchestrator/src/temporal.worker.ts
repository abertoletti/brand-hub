import {
  OnApplicationBootstrap,
  OnModuleDestroy,
  SetMetadata,
} from '@nestjs/common';
import { MetadataScanner } from '@nestjs/core';
import { NativeConnection, Worker, WorkerOptions } from '@temporalio/worker';
import { socialIntegrationList } from '@gitroom/nestjs-libraries/integrations/integration.manager';
import { emailQueues } from '@gitroom/nestjs-libraries/temporal/email.queues';
import {
  temporalConnectionOptions,
  temporalNamespace,
} from '@gitroom/nestjs-libraries/temporal/temporal.client';

const activity = Symbol('activity');
export const ActivityMethod = () => SetMetadata(activity, true);

// Method names are part of the persisted workflow history. Only register
// explicitly annotated methods, never private helpers on the same provider.
export function bindActivities(instances: object[]) {
  const scanner = new MetadataScanner();
  const handlers: Record<string, (...args: any[]) => unknown> = {};
  for (const instance of instances) {
    for (const name of scanner.getAllMethodNames(
      Object.getPrototypeOf(instance)
    )) {
      const method = Reflect.get(instance, name);
      if (!Reflect.getMetadata(activity, method)) continue;
      if (Object.hasOwn(handlers, name)) {
        throw new Error(`Duplicate Temporal activity: ${name}`);
      }
      handlers[name] = method.bind(instance);
    }
  }
  return handlers;
}

export function workerQueues(workflowsPath: string): WorkerOptions[] {
  // Pin providers with a low limit to one server by excluding them elsewhere.
  const excluded = new Set(
    (process.env.EXCLUDE_QUEUE || '').split(',').map((name) => name.trim())
  );
  const divider = Math.max(
    1,
    Number(process.env.WORKER_CONCURRENCY_DIVIDER) || 1
  );
  const queues: WorkerOptions[] = [];
  for (const provider of [
    { identifier: 'main', maxConcurrentJob: undefined },
    ...socialIntegrationList,
  ]) {
    const taskQueue = provider.identifier;
    if (taskQueue.includes('-') || excluded.has(taskQueue)) continue;
    queues.push({
      taskQueue,
      // Only main replays workflows. Other queues execute activities.
      ...(taskQueue === 'main' ? { workflowsPath } : {}),
      maxConcurrentActivityTaskExecutions: provider.maxConcurrentJob
        ? Math.max(1, Math.floor(provider.maxConcurrentJob / divider))
        : 1_000_000,
      maxHeartbeatThrottleInterval: '15s',
    });
  }
  for (const { taskQueue, perSecond } of Object.values(emailQueues)) {
    if (!excluded.has(taskQueue)) {
      queues.push({
        taskQueue,
        maxConcurrentActivityTaskExecutions: 10,
        maxTaskQueueActivitiesPerSecond: perSecond,
      });
    }
  }
  return queues;
}

export class TemporalWorkers
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private connection?: NativeConnection;
  private running: { worker: Worker; done: Promise<void> }[] = [];

  constructor(
    private workflowsPath: string,
    private instances: object[]
  ) {}

  async onApplicationBootstrap() {
    const activities = bindActivities(this.instances);
    const namespace = temporalNamespace();
    this.connection = await NativeConnection.connect(
      temporalConnectionOptions()
    );
    try {
      for (const queue of workerQueues(this.workflowsPath)) {
        const worker = await Worker.create({
          ...queue,
          namespace,
          connection: this.connection,
          activities,
        });
        // A failed poller must fail the process so PM2 can restart it.
        const done = worker.run();
        this.running.push({ worker, done });
      }
    } catch (error) {
      await this.onModuleDestroy();
      throw error;
    }
  }

  async onModuleDestroy() {
    for (const { worker } of this.running) {
      if (worker.getState() === 'RUNNING') worker.shutdown();
    }
    await Promise.allSettled(this.running.map(({ done }) => done));
    await this.connection?.close();
  }
}
