import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { idempotencyKeys, type TezAccountTx } from '@tezaccount/db';
import { StateConflictError } from './errors.js';
import { recordReplay } from './posting-observability.js';
import { currentRequestBranchId } from './request-branch.js';

export interface IdempotentTxOptions<T extends Record<string, unknown>> {
  organizationId: string;
  scope: string;
  idempotencyKey?: string;
  requestPayload: unknown;
  statusCode?: number;
  execute: () => Promise<T>;
}

function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => {
    if (typeof item === 'bigint') {
      return item.toString();
    }

    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const sorted: Record<string, unknown> = {};

      for (const k of Object.keys(item as Record<string, unknown>).sort()) {
        sorted[k] = (item as Record<string, unknown>)[k];
      }

      return sorted;
    }

    return item;
  });
}

function hashPayload(payload: unknown): string {
  const branchId = currentRequestBranchId();
  const body = branchId ? { __requestBranchId: branchId, payload } : payload;

  return createHash('sha256').update(stableJson(body)).digest('hex');
}

export async function runIdempotentTx<T extends Record<string, unknown>>(
  tx: TezAccountTx,
  options: IdempotentTxOptions<T>
): Promise<{ result: T; statusCode: number; replayed: boolean }> {
  const key = options.idempotencyKey?.trim();
  const targetStatus = options.statusCode ?? 201;

  if (!key) {
    return { result: await options.execute(), statusCode: targetStatus, replayed: false };
  }

  const requestHash = hashPayload(options.requestPayload);

  /* Reserve key atomically before side effects */
  const inserted = await tx
    .insert(idempotencyKeys)
    .values({
      organizationId: options.organizationId,
      scope: options.scope,
      idempotencyKey: key,
      requestHash,
      statusCode: 0,
      responseJson: {},
    })
    .onConflictDoNothing()
    .returning({ id: idempotencyKeys.id });

  if (inserted.length === 0) {
    const [existing] = await tx
      .select()
      .from(idempotencyKeys)
      .where(
        and(
          eq(idempotencyKeys.organizationId, options.organizationId),
          eq(idempotencyKeys.scope, options.scope),
          eq(idempotencyKeys.idempotencyKey, key)
        )
      )
      .for('update');

    if (!existing) {
      throw new StateConflictError('Concurrent idempotency key conflict; retry request');
    }

    if (!existing.requestHash || existing.requestHash !== requestHash) {
      throw new StateConflictError(
        'Idempotency-Key was already used with a different request payload',
        'IDEMPOTENCY_PAYLOAD_MISMATCH'
      );
    }

    recordReplay();

    return {
      result: existing.responseJson as T,
      statusCode: existing.statusCode || targetStatus,
      replayed: true,
    };
  }

  const result = await options.execute();
  const serializable = JSON.parse(stableJson(result)) as Record<string, unknown>;
  const reserved = inserted[0];

  if (reserved) {
    await tx
      .update(idempotencyKeys)
      .set({ statusCode: targetStatus, responseJson: serializable })
      .where(eq(idempotencyKeys.id, reserved.id));
  }

  return { result, statusCode: targetStatus, replayed: false };
}
