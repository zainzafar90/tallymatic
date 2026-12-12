import { costLayerConsumptions, supplierBills, type TezAccountTx } from '@tezaccount/db';
import { DomainError } from '../../infra/errors.js';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { formatScaledQty, QTY_SCALE, type QuarantineRelief } from './quarantine-settlement.helper.js';

export async function recordRmaCreditTx(tx: TezAccountTx, input: {
  organizationId: string;
  branchId: string;
  supplierId: string;
  settledDate: string;
  reference: string;
  journalId: string;
  totalMinor: bigint;
  relieved: QuarantineRelief;
}) {
  const { organizationId, branchId, supplierId, settledDate, totalMinor, journalId, relieved } = input;
  const { baseCurrency } = await resolveOrgBaseCurrencyTx(tx, organizationId);
  const billNumber = await nextDocumentNumberTx(tx, organizationId, branchId, 'VC', settledDate);

  /* Settlement already posted the Trade Creditors debit. */
  const [credit] = await tx.insert(supplierBills).values({
    organizationId, branchId, supplierId, docType: 'VC', billNumber, reference: input.reference,
    billDate: settledDate, dueDate: settledDate, currencyCode: baseCurrency, exchangeRate: '1.00000000',
    subtotalTxnMinor: totalMinor, taxTxnMinor: 0n, totalTxnMinor: totalMinor, paidTxnMinor: 0n, balanceDueTxnMinor: totalMinor,
    subtotalMinor: totalMinor, taxMinor: 0n, totalMinor, paidMinor: 0n, balanceDueMinor: totalMinor,
    status: 'approved', journalEntryId: journalId,
  }).returning({ id: supplierBills.id });

  if (!credit) {
    throw new DomainError('Failed to persist Supplier Credit', 500, 'SUPPLIER_CREDIT_FAILED');
  }

  if (relieved.splits.length > 0) {
    await tx.insert(costLayerConsumptions).values(relieved.splits.map((part, allocationSeq) => ({
      organizationId, costLayerId: part.layerId, consumerType: 'VC' as const, consumerId: credit.id,
      journalEntryId: journalId, qtyConsumedBase: formatScaledQty(part.qtyScaled), allocationSeq,
      unitTotalCostMinor: (part.costMinor * QTY_SCALE + part.qtyScaled / 2n) / part.qtyScaled, totalCostMinor: part.costMinor,
    })));
  }

  return credit.id;
}
