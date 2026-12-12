import type {
  invoiceUnitSlices,
  salesInvoices,
  salesReceipts,
  supplierBills,
  supplierPayments,
} from '@tezaccount/db';

function assertEq(actual: bigint, expected: bigint, message: string): void {
  if (actual !== expected) {
    throw new Error(`Invariant failed [${message}]: expected ${expected.toString()}, got ${actual.toString()}`);
  }
}

export function assertApSubledgerInvariants(params: {
  stage: string;
  baseCcy: string;
  billRows: Array<typeof supplierBills.$inferSelect>;
  sliceRows: Array<typeof invoiceUnitSlices.$inferSelect>;
  payRows: Array<typeof supplierPayments.$inferSelect>;
  glApBaseByParty: Map<string, bigint>;
  glApTxnByPartyCcy: Map<string, bigint>;
  glApFxrByParty: Map<string, bigint>;
}): void {
  const { stage, baseCcy, billRows, sliceRows, payRows, glApBaseByParty, glApTxnByPartyCcy, glApFxrByParty } = params;
  const slicesByBill = new Map<string, Array<typeof invoiceUnitSlices.$inferSelect>>();

  for (const sl of sliceRows) {
    if (sl.documentType !== 'VI') {
      continue;
    }

    if (sl.remainingAmountMinor < 0n || sl.remainingTxnMinor < 0n || sl.paidAmountMinor < 0n || sl.paidTxnMinor < 0n) {
      throw new Error(`Invariant failed [${stage}]: negative AP slice ${sl.id}`);
    }

    const list = slicesByBill.get(sl.documentId) ?? [];

    list.push(sl);
    slicesByBill.set(sl.documentId, list);
  }

  const subApBaseByParty = new Map<string, bigint>();
  const subApTxnByPartyCcy = new Map<string, bigint>();

  for (const b of billRows) {
    if (b.docType === 'VC') {
      subApBaseByParty.set(b.supplierId, (subApBaseByParty.get(b.supplierId) ?? 0n) - b.balanceDueMinor);
      continue;
    }

    if (b.docType !== 'VI' || b.status === 'draft') {
      continue;
    }

    const zeroBoth = b.balanceDueMinor === 0n && b.balanceDueTxnMinor === 0n;

    if ((b.status === 'paid') !== zeroBoth) {
      throw new Error(`Invariant failed [${stage}]: bill ${b.billNumber} status=${b.status} base=${b.balanceDueMinor} txn=${b.balanceDueTxnMinor}`);
    }

    const bSlices = slicesByBill.get(b.id) ?? [];

    if (bSlices.length > 0) {
      assertEq(bSlices.reduce((s, x) => s + x.remainingAmountMinor, 0n), b.balanceDueMinor, `${stage}: bill ${b.billNumber} slices base`);
      assertEq(bSlices.reduce((s, x) => s + x.remainingTxnMinor, 0n), b.balanceDueTxnMinor, `${stage}: bill ${b.billNumber} slices txn`);
    }

    subApBaseByParty.set(b.supplierId, (subApBaseByParty.get(b.supplierId) ?? 0n) + b.balanceDueMinor);
    const ccy = b.currencyCode.toUpperCase();

    if (ccy !== baseCcy) {
      const k = `${b.supplierId}::${ccy}`;

      subApTxnByPartyCcy.set(k, (subApTxnByPartyCcy.get(k) ?? 0n) + b.balanceDueTxnMinor);
    }
  }

  for (const p of payRows) {
    subApBaseByParty.set(p.supplierId, (subApBaseByParty.get(p.supplierId) ?? 0n) - p.unallocatedMinor);
    const ccy = p.currencyCode.toUpperCase();

    if (ccy !== baseCcy && p.unallocatedTxnMinor > 0n) {
      const k = `${p.supplierId}::${ccy}`;

      subApTxnByPartyCcy.set(k, (subApTxnByPartyCcy.get(k) ?? 0n) - p.unallocatedTxnMinor);
    }
  }

  for (const supId of new Set([...glApBaseByParty.keys(), ...subApBaseByParty.keys()])) {
    const glNet = (glApBaseByParty.get(supId) ?? 0n) - (glApFxrByParty.get(supId) ?? 0n);

    assertEq(glNet, subApBaseByParty.get(supId) ?? 0n, `${stage}: AP base parity supplier ${supId}`);
  }

  for (const k of new Set([...glApTxnByPartyCcy.keys(), ...subApTxnByPartyCcy.keys()])) {
    assertEq(glApTxnByPartyCcy.get(k) ?? 0n, subApTxnByPartyCcy.get(k) ?? 0n, `${stage}: AP txn parity ${k}`);
  }
}

export function assertArSubledgerInvariants(params: {
  stage: string;
  invoiceRows: Array<typeof salesInvoices.$inferSelect>;
  sliceRows: Array<typeof invoiceUnitSlices.$inferSelect>;
  receiptRows: Array<typeof salesReceipts.$inferSelect>;
  glDebtorsMinor: bigint;
  claimCreditMinor: bigint;
  glCustAdvanceMinor: bigint;
}): void {
  const { stage, invoiceRows, sliceRows, receiptRows, glDebtorsMinor, glCustAdvanceMinor } = params;
  const slicesByInv = new Map<string, Array<typeof invoiceUnitSlices.$inferSelect>>();

  for (const sl of sliceRows) {
    if (sl.documentType !== 'SI') {
      continue;
    }

    if (sl.remainingAmountMinor < 0n || sl.paidAmountMinor < 0n || sl.creditedAmountMinor < 0n) {
      throw new Error(`Invariant failed [${stage}]: negative AR slice ${sl.id}`);
    }

    const list = slicesByInv.get(sl.documentId) ?? [];

    list.push(sl);
    slicesByInv.set(sl.documentId, list);
  }

  let openSiMinor = 0n;
  let openScMinor = 0n;

  for (const inv of invoiceRows) {
    if (inv.docType === 'SC') {
      openScMinor += inv.totalMinor - inv.creditedMinor;
      continue;
    }

    if (inv.docType !== 'SI' || inv.status === 'draft') {
      continue;
    }

    if ((inv.status === 'paid') !== (inv.balanceDueMinor === 0n)) {
      throw new Error(`Invariant failed [${stage}]: invoice ${inv.invoiceNumber} status=${inv.status} bal=${inv.balanceDueMinor}`);
    }

    const invSlices = slicesByInv.get(inv.id) ?? [];

    if (invSlices.length > 0) {
      assertEq(invSlices.reduce((s, x) => s + x.remainingAmountMinor, 0n), inv.balanceDueMinor, `${stage}: invoice ${inv.invoiceNumber} slices`);
    }

    openSiMinor += inv.balanceDueMinor;
  }

  const unallocRcp = receiptRows.reduce((s, r) => s + r.unallocatedMinor, 0n);

  assertEq(glDebtorsMinor - glCustAdvanceMinor, openSiMinor - openScMinor - unallocRcp - params.claimCreditMinor, `${stage}: AR Debtors net parity`);
}
