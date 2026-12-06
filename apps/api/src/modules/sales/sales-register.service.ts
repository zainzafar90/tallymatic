import { and, asc, desc, eq } from 'drizzle-orm';
import {
  accounts,
  businessUnits,
  customers,
  employees,
  invoiceUnitSlices,
  products,
  salesInvoiceLines,
  salesInvoices,
  stockLots,
  withTenantTx,
  type TallymaticDb,
} from '@tallymatic/db';
import { minorToNumber, type BatchCreateInvoicesInput } from '@tallymatic/shared';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { createCombinedInvoiceInTx } from './combined-invoice.service.js';
export { getSalesInvoiceDetail } from './sales-invoice-detail.query.js';

export async function listSalesInvoicesRegister(db: TallymaticDb, organizationId: string) {
  return withTenantTx(db, organizationId, async (tx) => {
    const defaults = await resolveTenantDefaultsTx(tx, organizationId);
    const [invRows, lineRows, sliceRows, custRows, unitRows, prodRows, empRows, lotRows, acctRows] = await Promise.all([
      tx.select().from(salesInvoices).where(eq(salesInvoices.organizationId, organizationId)).orderBy(desc(salesInvoices.invoiceDate), desc(salesInvoices.createdAt)),
      tx.select().from(salesInvoiceLines).where(eq(salesInvoiceLines.organizationId, organizationId)),
      tx.select().from(invoiceUnitSlices).where(and(eq(invoiceUnitSlices.organizationId, organizationId), eq(invoiceUnitSlices.documentType, 'SI'))),
      tx.select().from(customers).where(eq(customers.organizationId, organizationId)).orderBy(asc(customers.businessName)),
      tx.select().from(businessUnits).where(eq(businessUnits.organizationId, organizationId)).orderBy(asc(businessUnits.priorityRank)),
      tx.select().from(products).where(eq(products.organizationId, organizationId)).orderBy(asc(products.code)),
      tx.select().from(employees).where(eq(employees.organizationId, organizationId)).orderBy(asc(employees.name)),
      tx.select().from(stockLots).where(and(eq(stockLots.organizationId, organizationId), eq(stockLots.warehouseId, defaults.mainWarehouseId))),
      tx.select().from(accounts).where(eq(accounts.organizationId, organizationId)).orderBy(asc(accounts.code)),
    ]);
    const custById = new Map(custRows.map((c) => [c.id, c]));
    const unitById = new Map(unitRows.map((u) => [u.id, u.name]));
    const lineCountByInv = new Map<string, number>();

    for (const l of lineRows) {
      lineCountByInv.set(l.invoiceId, (lineCountByInv.get(l.invoiceId) ?? 0) + 1);
    }

    const divsByInv = new Map<string, string[]>();

    for (const s of sliceRows) {
      const list = divsByInv.get(s.documentId) ?? [];
      const uName = unitById.get(s.businessUnitId) ?? 'Unit';

      if (!list.includes(uName)) {
        list.push(uName);
      }

      divsByInv.set(s.documentId, list);
    }

    const balByCust = new Map<string, bigint>();

    for (const inv of invRows) {
      const isOpenPosted = inv.status === 'approved' || inv.status === 'partially_paid';

      if (inv.docType === 'SI' && isOpenPosted && inv.balanceDueMinor > 0n) {
        balByCust.set(inv.customerId, (balByCust.get(inv.customerId) ?? 0n) + inv.balanceDueMinor);
      }
    }

    return {
      invoices: invRows.map((i) => {
        const c = custById.get(i.customerId);

        return {
          id: i.id,
          docType: i.docType,
          invoiceNumber: i.invoiceNumber,
          reference: i.reference ?? '',
          customerId: i.customerId,
          customerName: c?.businessName ?? 'Customer',
          customerAccountNo: c?.accountNumber ?? '',
          invoiceDate: i.invoiceDate,
          dueDate: i.dueDate,
          subtotal: minorToNumber(i.subtotalMinor),
          discount: minorToNumber(i.discountMinor),
          tax: minorToNumber(i.taxMinor),
          total: minorToNumber(i.totalMinor),
          paid: minorToNumber(i.paidMinor),
          credited: minorToNumber(i.creditedMinor),
          balanceDue: minorToNumber(i.balanceDueMinor),
          status: i.status,
          divisions: divsByInv.get(i.id) ?? [],
          lineCount: lineCountByInv.get(i.id) ?? 0,
          journalEntryId: i.journalEntryId,
        };
      }),
      customers: custRows.map((c) => ({
        id: c.id,
        accountNumber: c.accountNumber,
        name: c.businessName,
        phone: c.phone ?? '',
        termDays: c.termDays,
        creditLimit: minorToNumber(c.creditLimitMinor),
        openBalance: minorToNumber(balByCust.get(c.id) ?? 0n),
        defaultDiscountPct: c.defaultDiscountBps / 100,
      })),
      products: prodRows.map((p) => {
        const prodLots = lotRows
          .filter((l) => l.productId === p.id && Number(l.qtyRemainingBase) > 0)
          .map((l) => ({
            id: l.id,
            lotCode: l.lotCode,
            qtyRemaining: Number(l.qtyRemainingBase),
            supplierWarrantyUntil: l.supplierWarrantyUntil,
          }));

        return {
          id: p.id,
          code: p.code,
          name: p.name,
          salePrice: minorToNumber(p.salePriceMinor),
          defaultBusinessUnitId: p.defaultBusinessUnitId,
          stockOnHand: prodLots.reduce((a, b) => a + b.qtyRemaining, 0),
          lots: prodLots,
        };
      }),
      businessUnits: unitRows.map((u) => ({ id: u.id, code: u.code, name: u.name })),
      bankAccounts: acctRows
        .filter((a) => a.isBankOrCash && a.status === 'active' && a.allowPaymentReceipt)
        .map((a) => ({ code: a.code, name: a.name })),
      salespeople: empRows
        .filter((e) => e.commissionEligible)
        .map((e) => ({ id: e.id, name: e.name, commissionRatePct: e.commissionRateBps / 100 })),
    };
  });
}

export async function batchCreateInvoices(
  db: TallymaticDb,
  params: BatchCreateInvoicesInput & { organizationId: string; actorId?: string; idempotencyKey?: string }
) {
  return withTenantTx(db, params.organizationId, async (tx) => {
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId: params.organizationId,
      scope: 'POST:/api/sales/invoices/batch',
      idempotencyKey: params.idempotencyKey,
      requestPayload: params.invoices,
      statusCode: 201,
      execute: async () => {
        const created: Array<{ id: string; invoiceNumber: string; total: number }> = [];

        for (const item of params.invoices) {
          const { invoice } = await createCombinedInvoiceInTx(tx, {
            ...item,
            organizationId: params.organizationId,
            actorId: params.actorId,
          });

          created.push({ id: invoice.id, invoiceNumber: invoice.invoiceNumber, total: minorToNumber(invoice.totalMinor) });
        }

        return { count: created.length, invoices: created };
      },
    });

    return { ...result, replayed };
  });
}
