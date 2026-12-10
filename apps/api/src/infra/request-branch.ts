import { AsyncLocalStorage } from 'node:async_hooks';
import { and, eq } from 'drizzle-orm';
import { branches, type TezAccountTx } from '@tezaccount/db';
import { z } from 'zod';
import { DomainError } from './errors.js';

const branchStore = new AsyncLocalStorage<{ branchId: string | undefined }>();
const uuidSchema = z.string().uuid();

export function runWithRequestBranch<T>(branchId: string | undefined, fn: () => Promise<T>): Promise<T> {
  return branchStore.run({ branchId }, fn);
}

export function currentRequestBranchId(): string | undefined {
  return branchStore.getStore()?.branchId;
}

export async function assertOrgBranchTx(
  tx: TezAccountTx,
  organizationId: string,
  branchId: string,
  options: { activeOnly: boolean }
): Promise<void> {
  if (!uuidSchema.safeParse(branchId).success) {
    throw new DomainError('Branch id is not valid', 400, 'INVALID_BRANCH');
  }

  const [row] = await tx
    .select({ status: branches.status })
    .from(branches)
    .where(and(eq(branches.id, branchId), eq(branches.organizationId, organizationId)))
    .limit(1);

  if (!row || (options.activeOnly && row.status !== 'active')) {
    throw new DomainError('Branch not found or inactive for this organization', 400, 'INVALID_BRANCH');
  }
}
