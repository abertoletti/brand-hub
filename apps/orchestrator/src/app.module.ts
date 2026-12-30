import { Module } from '@nestjs/common';
import { TemporalWorkers } from './temporal.worker';
import { PostActivity } from '@gitroom/orchestrator/activities/post.activity';
import { TemporalModule } from '@gitroom/nestjs-libraries/temporal/temporal.module';
import { DatabaseModule } from '@gitroom/nestjs-libraries/database/prisma/database.module';
import { AutopostActivity } from '@gitroom/orchestrator/activities/autopost.activity';
import { EmailActivity } from '@gitroom/orchestrator/activities/email.activity';
import { IntegrationsActivity } from '@gitroom/orchestrator/activities/integrations.activity';
import { VideoActivity } from '@gitroom/orchestrator/activities/video.activity';
import { MediaActivity } from '@gitroom/orchestrator/activities/media.activity';
import { ClippingActivity } from '@gitroom/orchestrator/activities/clipping.activity';
import { BillingActivity } from '@gitroom/orchestrator/activities/billing.activity';
import { VideoModule } from '@gitroom/nestjs-libraries/videos/video.module';
import { HealthController } from '@gitroom/orchestrator/health.controller';

const activities = [
  PostActivity,
  AutopostActivity,
  EmailActivity,
  IntegrationsActivity,
  VideoActivity,
  MediaActivity,
  ClippingActivity,
  BillingActivity,
];
@Module({
  imports: [DatabaseModule, VideoModule, TemporalModule],
  controllers: [HealthController],
  providers: [
    ...activities,
    {
      provide: TemporalWorkers,
      inject: activities,
      useFactory: (...instances: object[]) =>
        new TemporalWorkers(require.resolve('./workflows'), instances),
    },
  ],
  get exports() {
    return [...this.providers, ...this.imports];
  },
})
export class AppModule {}
