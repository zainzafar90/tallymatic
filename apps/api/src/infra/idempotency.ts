import { and, eq } from 'drizzle-orm';
import { idempotencyKeys, type TallymaticDb } from '@tallymatic/db';

type Tx = Parameters<Parameters<TallymaticDb['transaction']>[0]>[0];

export class StateConflictError extends Error {
  readonly statusCode = 409 as const;

  constructor(message: string) {
    super(message);
    this.name = 'StateConflictError';
  }
}

export interface IdempotentTxOptions<T extends Record<string, unknown>> {
  organizationId: string;
  scope: string;
  idempotencyKey?: string;
  execute: () => Promise<T>;
}

/**
 * Executes a state-transition transaction idempotently inside an active RLS tx.
 * On retry with the same (org, scope, key), replays the stored response without re-posting.
 */
export async function runIdempotentTx<T extends Record<string, unknown>>(
  tx: Tx,
  options: IdempotentTxOptions<T>
): Promise<{ result: T; replayed: boolean }> {
  const key = options.idempotencyKey?.trim();
  if (!key) {
    return { result: await options.execute(), replayed: false };
  }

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

  if (existing) {
    return { result: existing.responseJson as T, replayed: true };
  }

  const result = await options.execute();
  const serializable = JSON.parse(
    JSON.stringify(result, (_k, value) => (typeof value === 'bigint' ? value.toString() : value))
  ) as Record<string, unknown>;

  await tx.insert(idempotencyKeys).values({
    organizationId: options.organizationId,
    scope: options.scope,
    idempotencyKey: key,
    statusCode: 200,
    responseJson: serializable,
  });

  return { result, replayed: false };
}
