import { randomBytes } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { customers, suppliers, withTenantTx, type TallymaticDb, type TallymaticTx } from '@tallymatic/db';
import {
  minorStringToBigInt,
  toMinor,
  type CreateCustomerInput,
  type UpdateCustomerInput,
} from '@tallymatic/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { nextMasterCodeTx } from '../ledger/document-sequence.js';
import { serializeCustomer } from './masters.query.js';

function resolveOptionalMinor(minorStr: string | undefined, major: string | number | undefined): bigint {
  if (minorStr !== undefined) {
    return minorStringToBigInt(minorStr);
  }

  if (major !== undefined) {
    return toMinor(major);
  }

  return 0n;
}

async function assertLinkedSupplierTx(
  tx: TallymaticTx,
  organizationId: string,
  supplierId: string | null | undefined
): Promise<void> {
  if (!supplierId) {
    return;
  }

  const [row] = await tx
    .select({ id: suppliers.id })
    .from(suppliers)
    .where(and(eq(suppliers.id, supplierId), eq(suppliers.organizationId, organizationId)))
    .limit(1);

  if (!row) {
    throw new DomainError('Linked supplier not found in this organization', 400, 'INVALID_LINKED_SUPPLIER');
  }
}

export async function createCustomer(
  db: TallymaticDb,
  input: CreateCustomerInput & { organizationId: string; idempotencyKey?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, idempotencyKey, ...payload } = input;
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId,
      idempotencyKey,
      scope: 'POST:/api/masters/customers',
      requestPayload: payload,
      execute: async () => {
        const defaults = await resolveTenantDefaultsTx(tx, organizationId);

        await assertLinkedSupplierTx(tx, organizationId, payload.linkedSupplierId);

        const accountNumber =
          payload.accountNumber ?? (await nextMasterCodeTx(tx, organizationId, defaults.branchId, 'CUST'));
        const creditLimitMinor = resolveOptionalMinor(payload.creditLimitMinor, payload.creditLimitMajor);
        const liveKhataToken = `kh_${randomBytes(12).toString('hex')}`;

        const [created] = await tx
          .insert(customers)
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
            creditLimitMinor,
            defaultDiscountBps: Math.round(payload.defaultDiscountPct * 100),
            ntn: payload.ntn ?? null,
            stn: payload.stn ?? null,
            cnic: payload.cnic ?? null,
            isTaxFiler: payload.isTaxFiler,
            portalEnabled: payload.portalEnabled ?? true,
            liveKhataToken,
            linkedSupplierId: payload.linkedSupplierId ?? null,
          })
          .returning();

        if (!created) {
          throw new DomainError('Failed to create customer', 500, 'CUSTOMER_CREATE_FAILED');
        }

        return serializeCustomer(created);
      },
    });

    return { customer: result, replayed };
  });
}

export async function updateCustomer(
  db: TallymaticDb,
  input: UpdateCustomerInput & { organizationId: string; customerId: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const [existing] = await tx
      .select()
      .from(customers)
      .where(and(eq(customers.id, input.customerId), eq(customers.organizationId, input.organizationId)))
      .limit(1);

    if (!existing) {
      throw new NotFoundError('Customer not found');
    }

    await assertLinkedSupplierTx(tx, input.organizationId, input.linkedSupplierId);

    const creditLimitMinor =
      input.creditLimitMinor !== undefined || input.creditLimitMajor !== undefined
        ? resolveOptionalMinor(input.creditLimitMinor, input.creditLimitMajor)
        : existing.creditLimitMinor;
    const defaultDiscountBps =
      input.defaultDiscountPct !== undefined
        ? Math.round(input.defaultDiscountPct * 100)
        : existing.defaultDiscountBps;

    const [updated] = await tx
      .update(customers)
      .set({
        accountNumber: input.accountNumber ?? existing.accountNumber,
        businessName: input.businessName ?? existing.businessName,
        contactName: input.contactName !== undefined ? input.contactName : existing.contactName,
        email: input.email !== undefined ? input.email : existing.email,
        phone: input.phone !== undefined ? input.phone : existing.phone,
        mobile: input.mobile !== undefined ? input.mobile : existing.mobile,
        billingAddress: input.billingAddress !== undefined ? input.billingAddress : existing.billingAddress,
        termDays: input.termDays ?? existing.termDays,
        creditLimitMinor,
        defaultDiscountBps,
        ntn: input.ntn !== undefined ? input.ntn : existing.ntn,
        stn: input.stn !== undefined ? input.stn : existing.stn,
        cnic: input.cnic !== undefined ? input.cnic : existing.cnic,
        isTaxFiler: input.isTaxFiler ?? existing.isTaxFiler,
        portalEnabled: input.portalEnabled ?? existing.portalEnabled,
        linkedSupplierId:
          input.linkedSupplierId !== undefined ? input.linkedSupplierId : existing.linkedSupplierId,
        status: input.status ?? existing.status,
      })
      .where(and(eq(customers.id, existing.id), eq(customers.organizationId, input.organizationId)))
      .returning();

    if (!updated) {
      throw new NotFoundError('Customer not found');
    }

    return serializeCustomer(updated);
  });
}
