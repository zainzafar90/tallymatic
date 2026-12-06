import { and, eq } from 'drizzle-orm';
import {
  accounts,
  businessUnits,
  withTenantTx,
  type TallymaticDb,
  type TallymaticTx,
} from '@tallymatic/db';
import type { CreateBusinessUnitInput, UpdateBusinessUnitInput } from '@tallymatic/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { serializeBusinessUnit } from './masters.query.js';

async function assertValidCashAccountTx(
  tx: TallymaticTx,
  organizationId: string,
  accountId: string | null | undefined
): Promise<void> {
  if (!accountId) {
    return;
  }

  const [acct] = await tx
    .select()
    .from(accounts)
    .where(and(eq(accounts.id, accountId), eq(accounts.organizationId, organizationId)))
    .limit(1);

  if (!acct || acct.status !== 'active' || !acct.isBankOrCash || !acct.allowPaymentReceipt) {
    throw new DomainError(
      'Default cashbox must reference an active bank/cash nominal that allows receipts',
      400,
      'INVALID_CASH_ACCOUNT'
    );
  }
}

export async function createBusinessUnit(
  db: TallymaticDb,
  input: CreateBusinessUnitInput & { organizationId: string; idempotencyKey?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, idempotencyKey, ...payload } = input;
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId,
      idempotencyKey,
      scope: 'POST:/api/masters/business-units',
      requestPayload: payload,
      execute: async () => {
        await assertValidCashAccountTx(tx, organizationId, payload.defaultCashAccountId);

        if (payload.isDefault) {
          await tx
            .update(businessUnits)
            .set({ isDefault: false })
            .where(eq(businessUnits.organizationId, organizationId));
        }

        const [created] = await tx
          .insert(businessUnits)
          .values({
            organizationId,
            code: payload.code.toUpperCase(),
            name: payload.name,
            colorHex: payload.colorHex,
            priorityRank: payload.priorityRank,
            defaultCashAccountId: payload.defaultCashAccountId ?? null,
            isDefault: payload.isDefault,
          })
          .returning();

        if (!created) {
          throw new DomainError('Failed to create business unit', 500, 'UNIT_CREATE_FAILED');
        }

        return serializeBusinessUnit(created);
      },
    });

    return { businessUnit: result, replayed };
  });
}

export async function updateBusinessUnit(
  db: TallymaticDb,
  input: UpdateBusinessUnitInput & { organizationId: string; unitId: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const [existing] = await tx
      .select()
      .from(businessUnits)
      .where(and(eq(businessUnits.id, input.unitId), eq(businessUnits.organizationId, input.organizationId)))
      .limit(1);

    if (!existing) {
      throw new NotFoundError('Business unit not found');
    }

    await assertValidCashAccountTx(tx, input.organizationId, input.defaultCashAccountId);

    if (input.isDefault) {
      await tx
        .update(businessUnits)
        .set({ isDefault: false })
        .where(eq(businessUnits.organizationId, input.organizationId));
    }

    const [updated] = await tx
      .update(businessUnits)
      .set({
        code: input.code ? input.code.toUpperCase() : existing.code,
        name: input.name ?? existing.name,
        colorHex: input.colorHex ?? existing.colorHex,
        priorityRank: input.priorityRank ?? existing.priorityRank,
        defaultCashAccountId:
          input.defaultCashAccountId !== undefined
            ? input.defaultCashAccountId
            : existing.defaultCashAccountId,
        isDefault: input.isDefault ?? existing.isDefault,
        status: input.status ?? existing.status,
      })
      .where(and(eq(businessUnits.id, existing.id), eq(businessUnits.organizationId, input.organizationId)))
      .returning();

    if (!updated) {
      throw new NotFoundError('Business unit not found');
    }

    return serializeBusinessUnit(updated);
  });
}
