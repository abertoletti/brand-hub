import { createRequire } from 'node:module';
import { Prisma } from '@prisma/client';

export interface UsageReason {
  code: string;
  message: string;
  count?: number;
  ids?: string[];
}

// Brand Folio keeps its own records about media and channels in a separate
// schema. Its checks lock the rows and run in the transaction of the change,
// so a file or a channel can't get a new use while it is being removed.
interface BrandHub {
  mediaUsage(
    tx: Prisma.TransactionClient,
    org: string,
    ids: string[]
  ): Promise<{ id: string; blockers: UsageReason[] }[]>;
  channelUsage(
    tx: Prisma.TransactionClient,
    org: string,
    id: string
  ): Promise<UsageReason[]>;
  record(
    tx: Prisma.TransactionClient,
    org: string,
    actor: string,
    action: string,
    items: { kind: string; id: string; details?: Record<string, unknown> }[]
  ): Promise<void>;
}

// The production image installs the optional CommonJS module outside /app.
export function loadBrandHub() {
  const path = process.env.BRAND_HUB_MODULE;
  return path ? createRequire(__filename)(path) : undefined;
}

export const brandHub = (): BrandHub | undefined => loadBrandHub()?.usage;
