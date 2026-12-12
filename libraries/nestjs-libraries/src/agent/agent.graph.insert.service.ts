import { Injectable, ServiceUnavailableException } from '@nestjs/common';

// Retain the injection token for controllers shared with the publishing engine.
@Injectable()
export class AgentGraphInsertService {
  newPost(..._args: unknown[]): any {
    throw new ServiceUnavailableException('Internal AI is disabled on this instance.');
  }
}
