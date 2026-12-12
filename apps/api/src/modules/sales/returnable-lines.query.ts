import { and, asc, desc, eq, inArray, ne, notInArray, or, sql } from 'drizzle-orm';
import {
  businessUnits, claims, customers, invoiceUnitSlices, products, salesInvoiceLines, salesInvoices,
  withTenantTx, type TezAccountDb,
} from '@tezaccount/db';
import { minorToNumber, toMinor } from '@tezaccount/shared';
import { escapeLikeToken } from '../../infra/pagination.helper.js';
import { todayIsoDate } from '../../infra/tenant-context.js';
import { queryPartyBalancesAsOfTx } from '../ledger/party-ledger.query.js';
import { soldProductFields } from './sold-product-fields.js';

const QTY_SCALE = 10_000n;

function fromScaledQty(scaled: bigint): number {
  return Number(scaled) / Number(QTY_SCALE);
}

function computeWarrantyInfo(todayIso: string, claimExpiresAt: string | null) {
  if (!claimExpiresAt) {
    return { warrantyDaysLeft: null as number | null, warrantyStatus: 'none' as const };
  }

  const diffDays = Math.floor((Date.parse(`${claimExpiresAt}T00:00:00Z`) - Date.parse(`${todayIso}T00:00:00Z`)) / 86_400_000);

  return {
    warrantyDaysLeft: diffDays,
    warrantyStatus: diffDays >= 0 ? ('in_warranty' as const) : ('expired' as const),
  };
}

export interface ListReturnableLinesOptions {
  customerId?: string;
  productId?: string;
  invoiceId?: string;
  lineId?: string;
  q?: string;
  limit?: number;
}

export interface ReturnableLineDto {
  lineId: string;
  invoiceId: string;
  invoiceNumber: string;
  invoiceDate: string;
  reference: string;
  invoiceStatus: string;
  invoiceTotal: number;
  invoiceBalanceDue: number;
  lineTotalMinor: string;
  customerBalanceMinor: string;
  customerId: string;
  customerName: string;
  customerAccountNumber: string;
  productId: string;
  productCode: string;
  productName: string;
  serialNumber: string | null;
  businessUnitId: string;
  divisionName: string;
  unitSliceRemaining: number;
  qtySold: number;
  qtyCredited: number;
  qtyClaimed: number;
  returnableQty: number;
  unitNetRate: number;
  claimExpiresAt: string | null;
  warrantyDaysLeft: number | null;
  warrantyStatus: 'in_warranty' | 'expired' | 'none';
}

export async function listReturnableInvoiceLines(
  db: TezAccountDb,
  organizationId: string,
  opts?: ListReturnableLinesOptions
): Promise<{ lines: ReturnableLineDto[] }> {
  const limit = Math.min(Math.max(opts?.limit ?? 40, 1), 100);
  const q = (opts?.q ?? '').trim();
  const todayIso = todayIsoDate();

  return withTenantTx(
    db,
    organizationId,
    async (tx) => {
      const clauses = [
        eq(salesInvoices.organizationId, organizationId),
        eq(salesInvoices.docType, 'SI'),
        notInArray(salesInvoices.status, ['draft', 'pending_approval', 'voided']),
        sql`${salesInvoiceLines.creditedQtyBase} < ${salesInvoiceLines.qtyBase}`,
      ];

      if (opts?.customerId) {
        clauses.push(eq(salesInvoices.customerId, opts.customerId));
      }

      if (opts?.lineId) {
        clauses.push(eq(salesInvoiceLines.id, opts.lineId));
      }

      if (opts?.productId) {
        clauses.push(eq(salesInvoiceLines.productId, opts.productId));
      }

      if (opts?.invoiceId) {
        clauses.push(eq(salesInvoices.id, opts.invoiceId));
      }

      if (q) {
        const esc = `%${escapeLikeToken(q.toLowerCase())}%`;

        clauses.push(
          or(
            sql`LOWER(${salesInvoices.invoiceNumber}) LIKE ${esc} ESCAPE '\\'`,
            sql`LOWER(COALESCE(${salesInvoices.reference}, '')) LIKE ${esc} ESCAPE '\\'`,
            sql`LOWER(${salesInvoiceLines.soldProductCode}) LIKE ${esc} ESCAPE '\\'`,
            sql`LOWER(${salesInvoiceLines.soldProductName}) LIKE ${esc} ESCAPE '\\'`,
            sql`LOWER(${salesInvoiceLines.serialNumber}) LIKE ${esc} ESCAPE '\\'`,
            sql`LOWER(${products.code}) LIKE ${esc} ESCAPE '\\'`,
            sql`LOWER(${products.name}) LIKE ${esc} ESCAPE '\\'`,
            sql`LOWER(${customers.businessName}) LIKE ${esc} ESCAPE '\\'`
          ) ?? sql`TRUE`
        );
      }

      const claimed = tx
        .select({
          lineId: claims.sourceInvoiceLineId,
          qty: sql<string>`sum(${claims.qtyBase})`.as('claimed_qty'),
        })
        .from(claims)
        .where(and(eq(claims.organizationId, organizationId), ne(claims.claimStatus, 'rejected')))
        .groupBy(claims.sourceInvoiceLineId)
        .as('claimed');

      clauses.push(sql`${salesInvoiceLines.qtyBase} > ${salesInvoiceLines.creditedQtyBase} + coalesce(${claimed.qty}, 0)`);

      const candidateRows = await tx
        .select({
          lineId: salesInvoiceLines.id, invoiceId: salesInvoices.id, invoiceNumber: salesInvoices.invoiceNumber,
          invoiceDate: salesInvoices.invoiceDate, reference: salesInvoices.reference, invoiceStatus: salesInvoices.status,
          invoiceTotalMinor: salesInvoices.totalMinor, invoiceBalanceDueMinor: salesInvoices.balanceDueMinor,
          customerId: customers.id, customerName: customers.businessName, customerAccountNumber: customers.accountNumber,
          productId: products.id, serialNumber: salesInvoiceLines.serialNumber, ...soldProductFields,
          businessUnitId: salesInvoiceLines.businessUnitId, divisionName: businessUnits.name,
          claimedQty: claimed.qty,
          qtyBase: salesInvoiceLines.qtyBase, creditedQtyBase: salesInvoiceLines.creditedQtyBase,
          lineTotalMinor: salesInvoiceLines.lineTotalMinor, claimExpiresAt: salesInvoiceLines.claimExpiresAt,
        })
        .from(salesInvoiceLines)
        .innerJoin(salesInvoices, and(eq(salesInvoices.organizationId, organizationId), eq(salesInvoices.id, salesInvoiceLines.invoiceId)))
        .innerJoin(customers, and(eq(customers.organizationId, organizationId), eq(customers.id, salesInvoices.customerId)))
        .innerJoin(products, and(eq(products.organizationId, organizationId), eq(products.id, salesInvoiceLines.productId)))
        .leftJoin(businessUnits, and(eq(businessUnits.organizationId, organizationId), eq(businessUnits.id, salesInvoiceLines.businessUnitId)))
        .leftJoin(claimed, eq(claimed.lineId, salesInvoiceLines.id))
        .where(and(...clauses))
        .orderBy(sql`CASE WHEN ${salesInvoices.balanceDueMinor} > 0 THEN 0 ELSE 1 END`, desc(salesInvoices.invoiceDate), desc(salesInvoices.createdAt), asc(salesInvoiceLines.lineNo), asc(salesInvoiceLines.id))
        .limit(limit);

      if (candidateRows.length === 0) {
        return { lines: [] };
      }

      const partyIds = [...new Set(candidateRows.map(row => row.customerId))];
      const balances = await queryPartyBalancesAsOfTx(tx, organizationId, 'customer', undefined, partyIds);
      const invIds = [...new Set(candidateRows.map((r) => r.invoiceId))];
      const sliceRows = await tx
        .select({
          documentId: invoiceUnitSlices.documentId, businessUnitId: invoiceUnitSlices.businessUnitId,
          remainingAmountMinor: invoiceUnitSlices.remainingAmountMinor,
        })
        .from(invoiceUnitSlices)
        .where(and(eq(invoiceUnitSlices.organizationId, organizationId), eq(invoiceUnitSlices.documentType, 'SI'), inArray(invoiceUnitSlices.documentId, invIds)));
      const sliceRemainingByKey = new Map(sliceRows.map((s) => [`${s.documentId}::${s.businessUnitId}`, s.remainingAmountMinor]));
      const lines: ReturnableLineDto[] = [];

      for (const row of candidateRows) {
        const soldScaled = toMinor(row.qtyBase, 4);
        const creditedScaled = toMinor(row.creditedQtyBase, 4);
        const claimedScaled = toMinor(row.claimedQty ?? '0', 4);
        const returnableScaled = soldScaled - creditedScaled - claimedScaled;

        if (returnableScaled <= 0n) {
          continue;
        }

        const qtySold = fromScaledQty(soldScaled);
        const unitNetRate = minorToNumber((row.lineTotalMinor * QTY_SCALE + soldScaled / 2n) / soldScaled);
        const warranty = computeWarrantyInfo(todayIso, row.claimExpiresAt ?? null);

        lines.push({
          lineId: row.lineId, invoiceId: row.invoiceId, invoiceNumber: row.invoiceNumber, invoiceDate: row.invoiceDate,
          reference: row.reference ?? '', invoiceStatus: row.invoiceStatus, invoiceTotal: minorToNumber(row.invoiceTotalMinor),
          invoiceBalanceDue: minorToNumber(row.invoiceBalanceDueMinor), customerId: row.customerId, customerName: row.customerName,
          lineTotalMinor: row.lineTotalMinor.toString(), customerBalanceMinor: (balances.get(row.customerId) ?? 0n).toString(),
          customerAccountNumber: row.customerAccountNumber, productId: row.productId, productCode: row.productCode,
          productName: row.productName, serialNumber: row.serialNumber, businessUnitId: row.businessUnitId, divisionName: row.divisionName ?? 'General',
          unitSliceRemaining: minorToNumber(sliceRemainingByKey.get(`${row.invoiceId}::${row.businessUnitId}`) ?? row.invoiceBalanceDueMinor),
          qtySold, qtyCredited: fromScaledQty(creditedScaled), qtyClaimed: fromScaledQty(claimedScaled),
          returnableQty: fromScaledQty(returnableScaled), unitNetRate, claimExpiresAt: row.claimExpiresAt ?? null,
          warrantyDaysLeft: warranty.warrantyDaysLeft, warrantyStatus: warranty.warrantyStatus,
        });
      }

      return { lines };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
