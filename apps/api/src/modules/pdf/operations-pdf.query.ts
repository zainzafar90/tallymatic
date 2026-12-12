import { and, eq } from 'drizzle-orm';
import { fixedAssets, journalEntries, landedCosts, lettersOfCredit, suppliers, type TezAccountTx } from '@tezaccount/db';
import { formatDisplayDate } from '@tezaccount/shared';
import { ForbiddenError, NotFoundError } from '../../infra/errors.js';
import type { AuthenticatedContext } from '../../infra/tenant-context.js';
import type { PrintDocument } from './document-pdf.renderer.js';
import { documentAmount } from './order-pdf.query.js';
import { isCostHiddenForActorTx } from './pdf-access.helper.js';
import { A4_CONTENT_W, type OrgLetterhead } from './pdf-core.helper.js';

type RecordSheet = Omit<PrintDocument, 'columns' | 'signatures'>;

function sheet(values: RecordSheet): PrintDocument {
  return {
    ...values,
    columns: [
      { label: 'Description', width: A4_CONTENT_W * 0.58 },
      { label: 'Value', width: A4_CONTENT_W * 0.42, align: 'right' },
    ],
    signatures: ['Prepared by', 'Checked by'],
  };
}

function amount(value: bigint, currency: string) {
  return currency + ' ' + documentAmount(value, currency);
}

async function checkCosts(tx: TezAccountTx, actor: AuthenticatedContext) {
  const { organizationId, actorId, actorRole, permissions, hideCostAndMargin } = actor;

  if (await isCostHiddenForActorTx(tx, organizationId, actorId, actorRole, permissions, hideCostAndMargin)) {
    throw new ForbiddenError('Document amounts are restricted by member policy or role');
  }
}

export async function assetPrintTx(tx: TezAccountTx, actor: AuthenticatedContext, id: string, org: OrgLetterhead) {
  await checkCosts(tx, actor);
  const [asset] = await tx.select().from(fixedAssets)
    .where(and(eq(fixedAssets.id, id), eq(fixedAssets.organizationId, actor.organizationId)));

  if (!asset) {
    throw new NotFoundError('Fixed Asset not found');
  }

  const money = (value: bigint) => amount(value, org.currency);
  const rows = [
    ['Acquisition cost', money(asset.costMinor)],
    ['Salvage value', money(asset.salvageMinor)],
    ['Accumulated depreciation', money(asset.accumulatedDepMinor)],
    ['Last depreciation run', asset.lastDepreciationDate ? formatDisplayDate(asset.lastDepreciationDate, org.dateFormat) : 'None recorded'],
  ];

  if (asset.disposalDate) {
    rows.push(['Disposal date', formatDisplayDate(asset.disposalDate, org.dateFormat)]);

    if (asset.disposalProceedsMinor !== null && asset.disposalGainLossMinor !== null) {
      rows.push(['Disposal proceeds', money(asset.disposalProceedsMinor)], ['Gain / loss', money(asset.disposalGainLossMinor)]);
    }
  }

  return sheet({
    title: 'FIXED ASSET CARD', number: asset.assetCode, date: asset.acquisitionDate, status: asset.status,
    subject: asset.name, details: [asset.category, asset.depreciationMethod.toUpperCase() + '   /   ' + asset.usefulLifeMonths + ' months'],
    rows, totals: [[asset.disposalDate ? 'NBV at disposal' : 'Net book value', money(asset.costMinor - asset.accumulatedDepMinor)]],
  });
}

export async function lcPrintTx(tx: TezAccountTx, actor: AuthenticatedContext, id: string, org: OrgLetterhead) {
  await checkCosts(tx, actor);
  const { organizationId } = actor;
  const [record] = await tx.select({ lc: lettersOfCredit, supplier: suppliers.businessName }).from(lettersOfCredit)
    .innerJoin(suppliers, and(eq(suppliers.organizationId, organizationId), eq(suppliers.id, lettersOfCredit.supplierId)))
    .where(and(eq(lettersOfCredit.id, id), eq(lettersOfCredit.organizationId, organizationId)));

  if (!record) {
    throw new NotFoundError('Letter of Credit not found');
  }

  const { lc, supplier } = record;
  const rows = [
    ['Face amount', amount(lc.amountMinor, lc.currencyCode)],
    ['Recorded rate', lc.exchangeRate],
    ['Recorded base amount', amount(lc.baseAmountMinor, org.currency)],
    ['Margin deposited', amount(lc.marginDepositMinor, org.currency)],
    ['Bank charges', amount(lc.bankChargesMinor, org.currency)],
  ];

  if (lc.settledDate && lc.settlementBaseMinor !== null) {
    rows.push(['Settlement date', formatDisplayDate(lc.settledDate, org.dateFormat)], ['Settlement', amount(lc.settlementBaseMinor, org.currency)]);
  }

  return sheet({
    title: 'LETTER OF CREDIT', number: lc.lcNumber, date: lc.openDate, status: lc.status, subject: supplier,
    details: ['Maturity   ' + formatDisplayDate(lc.maturityDate, org.dateFormat), lc.shipmentRef && 'Shipment   ' + lc.shipmentRef],
    rows, totals: [],
  });
}

export async function landedCostPrintTx(tx: TezAccountTx, actor: AuthenticatedContext, id: string, org: OrgLetterhead) {
  await checkCosts(tx, actor);
  const { organizationId } = actor;
  const [record] = await tx.select({
    voucher: landedCosts, status: journalEntries.status,
  }).from(landedCosts)
    .leftJoin(journalEntries, and(eq(journalEntries.organizationId, organizationId), eq(journalEntries.id, landedCosts.journalEntryId)))
    .where(and(eq(landedCosts.id, id), eq(landedCosts.organizationId, organizationId)));

  if (!record) {
    throw new NotFoundError('Landed Cost voucher not found');
  }

  const { voucher, status } = record;
  const money = (value: bigint) => amount(value, org.currency);

  return sheet({
    title: 'LANDED COST', number: voucher.voucherNo, date: voucher.date, status: status ?? 'Unlinked',
    subject: voucher.reference,
    details: [
      voucher.shipmentRef && 'Shipment   ' + voucher.shipmentRef,
      'Allocation   ' + voucher.allocationMethod.replaceAll('_', ' ') + '   /   Cost layers   ' + voucher.targetCostLayerIds.length,
    ],
    rows: [['Inventory capitalized', money(voucher.capitalizedMinor)], ['COGS catch-up', money(voucher.cogsCatchupMinor)]],
    totals: [['Total charges', money(voucher.totalChargesMinor)]],
  });
}
