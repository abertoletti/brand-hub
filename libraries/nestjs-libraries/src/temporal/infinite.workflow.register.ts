import { Global, Injectable, Module, OnModuleInit } from '@nestjs/common';
import { TemporalService } from '@gitroom/nestjs-libraries/temporal/temporal.client';

@Injectable()
export class InfiniteWorkflowRegister implements OnModuleInit {
  constructor(private _temporalService: TemporalService) {}

  async onModuleInit(): Promise<void> {
    if (!!process.env.RUN_CRON) {
      try {
        await this._temporalService.workflow.start('missingPostWorkflow', {
          workflowId: 'missing-post-workflow',
          taskQueue: 'main',
        });
      } catch (err) {}
    }

    if (!!process.env.STRIPE_PUBLISHABLE_KEY) {
      try {
        await this._temporalService.workflow.start('billingNoticesWorkflow', {
          workflowId: 'billing-notices-workflow',
          taskQueue: 'main',
        });
      } catch (err) {}
    }
  }
}

@Global()
@Module({
  imports: [],
  controllers: [],
  providers: [InfiniteWorkflowRegister],
  get exports() {
    return this.providers;
  },
})
export class InfiniteWorkflowRegisterModule {}
