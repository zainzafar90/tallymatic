import { matchesSelection } from './report-selection.js';
import { and, eq } from 'drizzle-orm';
import { accounts, customers, postDatedCheques as pdc, suppliers, type TezAccountTx } from '@tezaccount/db';
import { minorToNumber } from '@tezaccount/shared';
import { reportPeriod, reportTable, sumMinor } from './report-table.js';
import type { ReportRunRequest } from './report-types.js';

export async function runPdcReport(tx: TezAccountTx, req: ReportRunRequest, variant: string, hideCost: boolean) {
  const org = req.organizationId;
  const items = await tx.select({
    cheque: pdc, code: accounts.code, name: accounts.name, customer: customers.businessName, supplier: suppliers.businessName,
  }).from(pdc).innerJoin(accounts, and(eq(accounts.organizationId, org), eq(accounts.id, pdc.bankAccountId)))
    .leftJoin(customers, and(eq(customers.organizationId, org), eq(customers.id, pdc.partyId), eq(pdc.direction, 'PDCR')))
    .leftJoin(suppliers, and(eq(suppliers.organizationId, org), eq(suppliers.id, pdc.partyId), eq(pdc.direction, 'PDCP')))
    .where(and(
      eq(pdc.organizationId, org), reportPeriod(pdc.chequeDate, req),
      req.partyId ? eq(pdc.partyId, req.partyId) : undefined, req.status ? eq(pdc.status, req.status) : undefined,
      matchesSelection(pdc.bankAccountId, req.bankAccountId, req.bankAccountIds),
      hideCost || variant === 'pdc_customer' ? eq(pdc.direction, 'PDCR') : undefined,
      variant === 'pdc_supplier' ? eq(pdc.direction, 'PDCP') : undefined
    )).orderBy(pdc.chequeDate, pdc.chequeNumber, pdc.id);
  const totals = { cheques: items.length, total: sumMinor(items, item => item.cheque.amountMinor) };
  const rows = items.map(({ cheque: p, code, name, customer, supplier }) => ({
    chequeNumber: p.chequeNumber, direction: p.direction === 'PDCR' ? 'Customer PDC (In)' : 'Supplier PDC (Out)',
    party: customer ?? supplier, issuingBank: p.issuingBankName, depositAccount: code + ' · ' + name,
    chequeDate: p.chequeDate, depositDate: p.depositDate, amount: minorToNumber(p.amountMinor), status: p.status,
  }));

  return reportTable(req, [
    { key: 'chequeNumber', label: 'Cheque #' }, { key: 'direction', label: 'Direction' }, { key: 'party', label: 'Party' },
    { key: 'issuingBank', label: 'Issuing Bank' }, { key: 'depositAccount', label: 'Deposit Account' },
    { key: 'chequeDate', label: 'Cheque Date' }, { key: 'depositDate', label: 'Deposit Date' },
    { key: 'amount', label: 'Amount', type: 'number' }, { key: 'status', label: 'Status' },
  ], rows, totals);
}
