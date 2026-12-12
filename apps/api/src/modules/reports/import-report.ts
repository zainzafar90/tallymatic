import { and, desc, eq, sql } from 'drizzle-orm';
import { accounts, landedCosts as cost, lettersOfCredit as lc, products, suppliers, type TezAccountTx } from '@tezaccount/db';
import { CURRENCY_BY_CODE, minorStringToBigInt, minorToNumber } from '@tezaccount/shared';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { masterFieldFilter } from './master-field-filter.js';
import { matchesSelection } from './report-selection.js';
import { reportPeriod, reportTable, sumMinor } from './report-table.js';
import type { ReportRunRequest } from './report-types.js';

const voucher = [
  { key: 'kind', label: 'Type' }, { key: 'ref', label: 'Reference' }, { key: 'shipmentRef', label: 'Shipment' },
  { key: 'date', label: 'Date' }, { key: 'party', label: 'Party / Method' }, { key: 'currency', label: 'Currency' },
];
const amounts = [
  { key: 'foreignAmount', label: 'Foreign Amount', type: 'number' }, { key: 'amount', label: 'Base Amount', type: 'number' },
  { key: 'status', label: 'Status' },
] as const;

export async function importReport(tx: TezAccountTx, req: ReportRunRequest, variant: string) {
  const org = req.organizationId;
  const { baseCurrency, baseDigits } = await resolveOrgBaseCurrencyTx(tx, org);
  const fields = masterFieldFilter(suppliers.customFields, req);

  if (variant === 'lc_statement') {
    const entries = await tx.select({
      ref: lc.lcNumber, shipmentRef: lc.shipmentRef, date: lc.openDate, party: suppliers.businessName,
      currency: lc.currencyCode, foreign: lc.amountMinor, base: lc.baseAmountMinor, status: lc.status,
    }).from(lc).innerJoin(suppliers, and(eq(suppliers.organizationId, org), eq(suppliers.id, lc.supplierId)))
      .where(and(eq(lc.organizationId, org), reportPeriod(lc.openDate, req), fields,
        matchesSelection(lc.supplierId, req.partyId, req.supplierIds)))
      .orderBy(desc(lc.openDate), lc.lcNumber, lc.id);

    return reportTable(req, [...voucher, ...amounts], entries.map(({ foreign, base, ...row }) => ({
      kind: 'LC', ...row, foreignAmount: minorToNumber(foreign, CURRENCY_BY_CODE.get(row.currency)?.minorDigits ?? 2),
      amount: minorToNumber(base, baseDigits),
    })), { entries: entries.length, total: sumMinor(entries, e => e.base, baseDigits) });
  }

  const entries = await tx.select({
    ref: cost.voucherNo, reference: cost.reference, shipmentRef: cost.shipmentRef, date: cost.date, party: cost.allocationMethod,
    total: cost.totalChargesMinor, allocations: cost.allocationsJson, supplier: suppliers.businessName, nominal: accounts.code,
  }).from(cost).leftJoin(suppliers, and(eq(suppliers.organizationId, org), eq(suppliers.id, cost.supplierId)))
    .leftJoin(accounts, and(eq(accounts.organizationId, org), eq(accounts.id, cost.creditAccountId)))
    .where(and(
      eq(cost.organizationId, org), reportPeriod(cost.date, req), fields,
      matchesSelection(cost.supplierId, req.partyId, req.supplierIds),
      matchesSelection(accounts.sectionId, req.sectionId, req.sectionIds), matchesSelection(accounts.id, req.nominalId, req.nominalIds)
    )).orderBy(desc(cost.date), cost.voucherNo, cost.id);
  const ids = [...new Set(entries.flatMap(e => e.allocations.map(a => a.productId)))];
  const selected = ids.length ? await tx.select({ id: products.id, code: products.code, name: products.name })
    .from(products).where(and(eq(products.organizationId, org), sql`${products.id} = any(${sql.param(ids)}::uuid[])`)) : [];
  const names = new Map(selected.map(p => [p.id, p.code + ' · ' + p.name]));
  const amount = (v: string) => minorToNumber(minorStringToBigInt(v), baseDigits);
  const rows = entries.flatMap(({ total, allocations, ...row }) => {
    const detail = allocations.length ? allocations : [null];

    return detail.map(a => {
      const value = a ? amount(a.allocatedTotalMinor) : minorToNumber(total, baseDigits);

      return {
        kind: 'LND', ...row, currency: baseCurrency, amount: value, foreignAmount: value, status: 'allocated',
        layer: a?.layerId ?? null, product: a ? names.get(a.productId) ?? a.productId : null,
        capitalized: a ? amount(a.inventoryCapitalizedMinor) : null, catchup: a ? amount(a.cogsCatchupMinor) : null,
      };
    });
  });

  return reportTable(req, [
    ...voucher, { key: 'reference', label: 'Document Reference' }, { key: 'supplier', label: 'Supplier' },
    { key: 'nominal', label: 'Credit Nominal' }, { key: 'product', label: 'Product' }, { key: 'layer', label: 'Cost Layer ID' },
    ...amounts, { key: 'capitalized', label: 'Capitalized', type: 'number' }, { key: 'catchup', label: 'COGS Catch-up', type: 'number' },
  ], rows, { entries: entries.length, total: sumMinor(entries, e => e.total, baseDigits) });
}
