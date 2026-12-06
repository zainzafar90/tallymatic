import { and, eq } from 'drizzle-orm';
import { customers, suppliers, withTenantTx, type TallymaticDb, type TallymaticTx } from '@tallymatic/db';
import type { CreateSupplierInput, UpdateSupplierInput } from '@tallymatic/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { nextMasterCodeTx } from '../ledger/document-sequence.js';
import { serializeSupplier } from './masters.query.js';

async function assertLinkedCustomerTx(
  tx: TallymaticTx,
  organizationId: string,
  customerId: string | null | undefined
): Promise<void> {
  if (!customerId) {
    return;
  }

  const [row] = await tx
    .select({ id: customers.id })
    .from(customers)
    .where(and(eq(customers.id, customerId), eq(customers.organizationId, organizationId)))
    .limit(1);

  if (!row) {
    throw new DomainError('Linked customer not found in this organization', 400, 'INVALID_LINKED_CUSTOMER');
  }
}

export async function createSupplier(
  db: TallymaticDb,
  input: CreateSupplierInput & { organizationId: string; idempotencyKey?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, idempotencyKey, ...payload } = input;
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId,
      idempotencyKey,
      scope: 'POST:/api/masters/suppliers',
      requestPayload: payload,
      execute: async () => {
        const defaults = await resolveTenantDefaultsTx(tx, organizationId);

        await assertLinkedCustomerTx(tx, organizationId, payload.linkedCustomerId);

        const accountNumber =
          payload.accountNumber ?? (await nextMasterCodeTx(tx, organizationId, defaults.branchId, 'SUP'));

        const [created] = await tx
          .insert(suppliers)
          .values({
            organizationId,
            accountNumber,
            businessName: payload.businessName,
            contactName: payload.contactName ?? null,
            email: payload.email ?? null,
            phone: payload.phone ?? null,
            mobile: payload.mobile ?? null,
            billingAddress: payload.billingAddress ?? null,
            termDays: payload.termDays,
            defaultWhtRateCode: payload.defaultWhtRateCode ?? null,
            defaultSupplierWarrantyDays: payload.defaultSupplierWarrantyDays ?? null,
            ntn: payload.ntn ?? null,
            stn: payload.stn ?? null,
            isTaxFiler: payload.isTaxFiler,
            linkedCustomerId: payload.linkedCustomerId ?? null,
          })
          .returning();

        if (!created) {
          throw new DomainError('Failed to create supplier', 500, 'SUPPLIER_CREATE_FAILED');
        }

        return serializeSupplier(created);
      },
    });

    return { supplier: result, replayed };
  });
}

export async function updateSupplier(
  db: TallymaticDb,
  input: UpdateSupplierInput & { organizationId: string; supplierId: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const [existing] = await tx
      .select()
      .from(suppliers)
      .where(and(eq(suppliers.id, input.supplierId), eq(suppliers.organizationId, input.organizationId)))
      .limit(1);

    if (!existing) {
      throw new NotFoundError('Supplier not found');
    }

    await assertLinkedCustomerTx(tx, input.organizationId, input.linkedCustomerId);

    const [updated] = await tx
      .update(suppliers)
      .set({
        accountNumber: input.accountNumber ?? existing.accountNumber,
        businessName: input.businessName ?? existing.businessName,
        contactName: input.contactName !== undefined ? input.contactName : existing.contactName,
        email: input.email !== undefined ? input.email : existing.email,
        phone: input.phone !== undefined ? input.phone : existing.phone,
        mobile: input.mobile !== undefined ? input.mobile : existing.mobile,
        billingAddress: input.billingAddress !== undefined ? input.billingAddress : existing.billingAddress,
        termDays: input.termDays ?? existing.termDays,
        defaultWhtRateCode:
          input.defaultWhtRateCode !== undefined ? input.defaultWhtRateCode : existing.defaultWhtRateCode,
        defaultSupplierWarrantyDays:
          input.defaultSupplierWarrantyDays !== undefined
            ? input.defaultSupplierWarrantyDays
            : existing.defaultSupplierWarrantyDays,
        ntn: input.ntn !== undefined ? input.ntn : existing.ntn,
        stn: input.stn !== undefined ? input.stn : existing.stn,
        isTaxFiler: input.isTaxFiler ?? existing.isTaxFiler,
        linkedCustomerId:
          input.linkedCustomerId !== undefined ? input.linkedCustomerId : existing.linkedCustomerId,
        status: input.status ?? existing.status,
      })
      .where(and(eq(suppliers.id, existing.id), eq(suppliers.organizationId, input.organizationId)))
      .returning();

    if (!updated) {
      throw new NotFoundError('Supplier not found');
    }

    return serializeSupplier(updated);
  });
}
