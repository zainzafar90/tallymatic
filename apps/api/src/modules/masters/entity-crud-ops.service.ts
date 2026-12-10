import { and, asc, eq } from 'drizzle-orm';
import {
  accounts,
  chequeBooks,
  employees,
  taxRates,
  warehouses,
  withTenantTx,
  type TezAccountDb,
} from '@tezaccount/db';
import {
  pctToBps,
  type CreateChequeBookInput,
  type UpdateEmployeeInput,
  type UpdateTaxRateInput,
  type UpdateWarehouseInput,
} from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';

export async function updateWarehouse(db: TezAccountDb, orgId: string, id: string, input: UpdateWarehouseInput) {
  return withTenantTx(db, orgId, async (tx) => {
    const [existing] = await tx.select().from(warehouses)
      .where(and(eq(warehouses.id, id), eq(warehouses.organizationId, orgId))).limit(1);

    if (!existing) {
      throw new NotFoundError('Warehouse not found');
    }

    const nextStatus = input.status ?? existing.status;
    const nextDefault = input.isDefault ?? existing.isDefault;

    if ((existing.isDefault || existing.warehouseType === 'quarantine_claim') && nextStatus !== 'active') {
      throw new DomainError('Cannot archive default or quarantine warehouse', 400, 'PROTECTED_WAREHOUSE');
    }

    if (nextDefault && (existing.warehouseType === 'quarantine_claim' || nextStatus !== 'active')) {
      throw new DomainError('Default warehouse must be an active non-quarantine warehouse', 400, 'PROTECTED_WAREHOUSE');
    }

    if (existing.isDefault && input.isDefault === false) {
      throw new DomainError('Promote another warehouse to default instead of unsetting default', 400, 'PROTECTED_WAREHOUSE');
    }

    if (input.isDefault) {
      await tx.update(warehouses).set({ isDefault: false }).where(eq(warehouses.organizationId, orgId));
    }

    const [updated] = await tx.update(warehouses)
      .set({
        name: input.name ?? existing.name,
        isDefault: nextDefault,
        status: nextStatus,
      })
      .where(and(eq(warehouses.id, id), eq(warehouses.organizationId, orgId))).returning();

    return { warehouse: updated };
  });
}

export async function updateTaxRate(db: TezAccountDb, orgId: string, id: string, input: UpdateTaxRateInput) {
  return withTenantTx(db, orgId, async (tx) => {
    const [existing] = await tx.select().from(taxRates)
      .where(and(eq(taxRates.id, id), eq(taxRates.organizationId, orgId))).limit(1);

    if (!existing) {
      throw new NotFoundError('Tax rate not found');
    }

    const [updated] = await tx.update(taxRates)
      .set({
        name: input.name ?? existing.name,
        rateBps: input.ratePct !== undefined ? pctToBps(input.ratePct) : existing.rateBps,
        status: input.status ?? existing.status,
      })
      .where(and(eq(taxRates.id, id), eq(taxRates.organizationId, orgId))).returning();

    return { rate: updated };
  });
}

export async function listChequeBooks(db: TezAccountDb, orgId: string) {
  return withTenantTx(db, orgId, async (tx) => {
    const [books, accts] = await Promise.all([
      tx.select().from(chequeBooks).where(eq(chequeBooks.organizationId, orgId)).orderBy(asc(chequeBooks.bookNumber)),
      tx.select({ id: accounts.id, code: accounts.code, name: accounts.name }).from(accounts).where(eq(accounts.organizationId, orgId)),
    ]);
    const acctById = new Map(accts.map((a) => [a.id, a]));

    return {
      chequeBooks: books.map((b) => ({
        ...b,
        bankCode: acctById.get(b.bankAccountId)?.code ?? '',
        bankName: acctById.get(b.bankAccountId)?.name ?? 'Bank Account',
        remainingLeaves: Math.max(0, b.endNumber - b.nextNumber + 1),
      })),
    };
  });
}

export async function createChequeBook(db: TezAccountDb, orgId: string, input: CreateChequeBookInput) {
  return withTenantTx(db, orgId, async (tx) => {
    const [bank] = await tx.select().from(accounts)
      .where(and(eq(accounts.organizationId, orgId), eq(accounts.code, input.bankAccountCode))).limit(1);

    if (!bank || !bank.isBankOrCash || bank.status !== 'active') {
      throw new DomainError(`Active bank account "${input.bankAccountCode}" not found`, 400, 'INVALID_BANK_NOMINAL');
    }

    const [created] = await tx.insert(chequeBooks).values({
      organizationId: orgId, bankAccountId: bank.id, bookNumber: input.bookNumber, prefix: input.prefix,
      startNumber: input.startNumber, endNumber: input.endNumber, nextNumber: input.startNumber, lowLeafAlert: input.lowLeafAlert,
    }).returning();

    return { chequeBook: created };
  });
}

export async function updateEmployee(db: TezAccountDb, orgId: string, id: string, input: UpdateEmployeeInput) {
  return withTenantTx(db, orgId, async (tx) => {
    const [existing] = await tx.select().from(employees)
      .where(and(eq(employees.id, id), eq(employees.organizationId, orgId))).limit(1);

    if (!existing) {
      throw new NotFoundError('Salesperson / employee not found');
    }

    const [updated] = await tx.update(employees)
      .set({
        name: input.name ?? existing.name,
        phone: input.phone !== undefined ? input.phone : existing.phone,
        email: input.email !== undefined ? input.email : existing.email,
        commissionRateBps: input.commissionRatePct !== undefined ? pctToBps(input.commissionRatePct) : existing.commissionRateBps,
        status: input.status ?? existing.status,
      })
      .where(and(eq(employees.id, id), eq(employees.organizationId, orgId))).returning();

    return { employee: updated };
  });
}
