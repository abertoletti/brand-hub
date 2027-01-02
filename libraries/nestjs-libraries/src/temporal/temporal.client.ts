import { Injectable, OnApplicationShutdown } from '@nestjs/common';
import { Client, Connection } from '@temporalio/client';

export function temporalConnectionOptions() {
  return {
    address: process.env.TEMPORAL_ADDRESS || 'localhost:7233',
    tls: process.env.TEMPORAL_TLS === 'true',
    apiKey: process.env.TEMPORAL_API_KEY || undefined,
  };
}

export const temporalNamespace = () =>
  process.env.TEMPORAL_NAMESPACE || 'default';

@Injectable()
export class TemporalService extends Client implements OnApplicationShutdown {
  constructor() {
    super({
      namespace: temporalNamespace(),
      connection: Connection.lazy(temporalConnectionOptions()),
    });
  }

  async onApplicationShutdown() {
    await this.connection.close();
  }
}
