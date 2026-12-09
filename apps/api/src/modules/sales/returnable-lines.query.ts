import { and, asc, desc, eq, inArray, ne, notInArray, or, sql } from 'drizzle-orm';
import {
  businessUnits, claims, customers, invoiceUnitSlices, products, salesInvoiceLines, salesInvoices,
  withTenantTx, type TallymaticDb,
} from '@tallymatic/db';
import { minorToNumber } from '@tallymatic/shared';
import { escapeLikeToken } from '../../infra/pagination.helper.js';
import { todayIsoDate } from '../../infra/tenant-context.js';

const QTY_SCALE = 10_000n;

function toScaledQty(raw: string | number): bigint {
  const num = typeof raw === 'string' ? Number(raw) : raw;

  return BigInt(Math.round(num * Number(QTY_SCALE)));
}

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
  customerId: string;
  customerName: string;
  customerAccountNumber: string;
  productId: string;
  productCode: string;
  productName: string;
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
  db: TallymaticDb,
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
            sql`LOWER(${products.code}) LIKE ${esc} ESCAPE '\\'`,
            sql`LOWER(${products.name}) LIKE ${esc} ESCAPE '\\'`,
            sql`LOWER(${customers.businessName}) LIKE ${esc} ESCAPE '\\'`
          ) ?? sql`TRUE`
        );
      }

      const candidateRows = await tx
        .select({
          lineId: salesInvoiceLines.id, invoiceId: salesInvoices.id, invoiceNumber: salesInvoices.invoiceNumber,
          invoiceDate: salesInvoices.invoiceDate, reference: salesInvoices.reference, invoiceStatus: salesInvoices.status,
          invoiceTotalMinor: salesInvoices.totalMinor, invoiceBalanceDueMinor: salesInvoices.balanceDueMinor,
          customerId: customers.id, customerName: customers.businessName, customerAccountNumber: customers.accountNumber,
          productId: products.id, productCode: products.code, productName: products.name,
          businessUnitId: salesInvoiceLines.businessUnitId, divisionName: businessUnits.name,
          qtyBase: salesInvoiceLines.qtyBase, creditedQtyBase: salesInvoiceLines.creditedQtyBase,
          lineTotalMinor: salesInvoiceLines.lineTotalMinor, claimExpiresAt: salesInvoiceLines.claimExpiresAt,
        })
        .from(salesInvoiceLines)
        .innerJoin(salesInvoices, and(eq(salesInvoices.organizationId, organizationId), eq(salesInvoices.id, salesInvoiceLines.invoiceId)))
        .innerJoin(customers, and(eq(customers.organizationId, organizationId), eq(customers.id, salesInvoices.customerId)))
        .innerJoin(products, and(eq(products.organizationId, organizationId), eq(products.id, salesInvoiceLines.productId)))
        .leftJoin(businessUnits, and(eq(businessUnits.organizationId, organizationId), eq(businessUnits.id, salesInvoiceLines.businessUnitId)))
        .where(and(...clauses))
        .orderBy(sql`CASE WHEN ${salesInvoices.balanceDueMinor} > 0 THEN 0 ELSE 1 END`, desc(salesInvoices.invoiceDate), desc(salesInvoices.createdAt), asc(salesInvoiceLines.lineNo))
        .limit(limit * 2);

      const lineIds = candidateRows.map((r) => r.lineId);
      const invIds = [...new Set(candidateRows.map((r) => r.invoiceId))];
      const [claimRows, sliceRows] = await Promise.all([
        lineIds.length > 0
          ? tx.select({ sourceInvoiceLineId: claims.sourceInvoiceLineId, qtyBase: claims.qtyBase }).from(claims)
              .where(and(eq(claims.organizationId, organizationId), inArray(claims.sourceInvoiceLineId, lineIds), ne(claims.claimStatus, 'rejected')))
          : Promise.resolve([]),
        invIds.length > 0
          ? tx.select({ documentId: invoiceUnitSlices.documentId, businessUnitId: invoiceUnitSlices.businessUnitId, remainingAmountMinor: invoiceUnitSlices.remainingAmountMinor })
              .from(invoiceUnitSlices)
              .where(and(eq(invoiceUnitSlices.organizationId, organizationId), eq(invoiceUnitSlices.documentType, 'SI'), inArray(invoiceUnitSlices.documentId, invIds)))
          : Promise.resolve([]),
      ]);
      const sliceRemainingByKey = new Map(sliceRows.map((s) => [`${s.documentId}::${s.businessUnitId}`, s.remainingAmountMinor]));
      const claimedByLine = new Map<string, bigint>();

      for (const cl of claimRows) {
        if (cl.sourceInvoiceLineId) {
          claimedByLine.set(cl.sourceInvoiceLineId, (claimedByLine.get(cl.sourceInvoiceLineId) ?? 0n) + toScaledQty(cl.qtyBase));
        }
      }

      const lines: ReturnableLineDto[] = [];

      for (const row of candidateRows) {
        const soldScaled = toScaledQty(row.qtyBase);
        const creditedScaled = toScaledQty(row.creditedQtyBase);
        const claimedScaled = claimedByLine.get(row.lineId) ?? 0n;
        const returnableScaled = soldScaled - creditedScaled - claimedScaled;

        if (returnableScaled <= 0n) {
          continue;
        }

        const qtySold = fromScaledQty(soldScaled);
        const unitNetRate = qtySold > 0 ? Math.round(Number(row.lineTotalMinor) / qtySold) / 100 : 0;
        const warranty = computeWarrantyInfo(todayIso, row.claimExpiresAt ?? null);

        lines.push({
          lineId: row.lineId, invoiceId: row.invoiceId, invoiceNumber: row.invoiceNumber, invoiceDate: row.invoiceDate,
          reference: row.reference ?? '', invoiceStatus: row.invoiceStatus, invoiceTotal: minorToNumber(row.invoiceTotalMinor),
          invoiceBalanceDue: minorToNumber(row.invoiceBalanceDueMinor), customerId: row.customerId, customerName: row.customerName,
          customerAccountNumber: row.customerAccountNumber, productId: row.productId, productCode: row.productCode,
          productName: row.productName, businessUnitId: row.businessUnitId, divisionName: row.divisionName ?? 'General',
          unitSliceRemaining: minorToNumber(sliceRemainingByKey.get(`${row.invoiceId}::${row.businessUnitId}`) ?? row.invoiceBalanceDueMinor),
          qtySold, qtyCredited: fromScaledQty(creditedScaled), qtyClaimed: fromScaledQty(claimedScaled),
          returnableQty: fromScaledQty(returnableScaled), unitNetRate, claimExpiresAt: row.claimExpiresAt ?? null,
          warrantyDaysLeft: warranty.warrantyDaysLeft, warrantyStatus: warranty.warrantyStatus,
        });

        if (lines.length >= limit) {
          break;
        }
      }

      return { lines };
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' }
  );
}
