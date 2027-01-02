import { Global, Module } from '@nestjs/common';
import { TemporalService } from './temporal.client';

@Global()
@Module({ providers: [TemporalService], exports: [TemporalService] })
export class TemporalModule {}
