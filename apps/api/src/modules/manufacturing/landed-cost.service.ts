import { and, eq, inArray } from 'drizzle-orm';
import { applyLandedCostAllocation, type JournalLineInput } from '@tezaccount/accounting-core';
import { accounts, auditLogs, inventoryCostLayers, landedCosts, products, warehouses, withTenantTx, type TezAccountDb } from '@tezaccount/db';
import { minorToNumber, toMinor, type PostLandedCostInput } from '@tezaccount/shared';
import { DomainError } from '../../infra/errors.js';
import { runIdempotentTx } from '../../infra/idempotency.js';
import { resolveTenantDefaultsTx } from '../../infra/tenant-context.js';
import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { nextDocumentNumberTx } from '../ledger/document-sequence.js';
import { ensureDefaultCoaAccountsTx } from '../ledger/ensure-extended-coa.js';
import { postJournalInTx } from '../ledger/journal-writer.js';
import { NOMINAL_CODES } from '../ledger/nominal-codes.js';
import { receivingUnitsTx } from '../purchases/receipt-lot-units.js';
import { resolveMoneyMinor } from '../tranches/tranche-plan.js';
import { originalCostByLayerTx } from './landed-cost-basis.js';
import { allocateSoldCostTx } from './landed-cost-cogs.js';
import { lockLandedCostLayersTx } from './landed-cost-sources.js';

export async function postLandedCost(
  db: TezAccountDb,
  input: PostLandedCostInput & { organizationId: string; actorId?: string; idempotencyKey?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const { organizationId, actorId, idempotencyKey, ...payload } = input;
    const { result, replayed } = await runIdempotentTx(tx, {
      organizationId,
      scope: 'POST:/api/manufacturing/landed-costs',
      idempotencyKey,
      requestPayload: payload,
      statusCode: 201,
      execute: async () => {
        const { baseCurrency, baseDigits } = await resolveOrgBaseCurrencyTx(tx, organizationId);
        const totalChargesMinor = resolveMoneyMinor(payload.totalChargesMinor, payload.totalChargesMajor, 'landed cost charges', baseDigits);

        if (totalChargesMinor <= 0n) {
          throw new DomainError('Landed cost charges must be positive', 400, 'INVALID_CHARGES');
        }

        const uniqueIds = [...new Set(payload.targetCostLayerIds)];
        const creditCode = payload.creditAccountCode ?? NOMINAL_CODES.LANDED_COST_CLEARING;

        await ensureDefaultCoaAccountsTx(tx, organizationId, [creditCode, NOMINAL_CODES.LANDED_COST_CLEARING]);
        const layerRows = await lockLandedCostLayersTx(tx, organizationId, uniqueIds, payload.date);
        const [defaults, whRows, [creditAcct]] = await Promise.all([
          resolveTenantDefaultsTx(tx, organizationId),
          tx.select().from(warehouses).where(eq(warehouses.organizationId, organizationId)),
          tx.select().from(accounts).where(and(eq(accounts.organizationId, organizationId), eq(accounts.code, creditCode))).limit(1),
        ]);

        if (!creditAcct || creditAcct.status !== 'active' || creditAcct.isControlAccount) {
          throw new DomainError(
            `Credit account ${creditCode} must be an active non-control nominal`,
            400,
            'INVALID_CREDIT_ACCOUNT'
          );
        }

        if (creditAcct.currencyCode.toUpperCase() !== baseCurrency) {
          throw new DomainError(
            `Landed cost offset account ${creditCode} must be in ${baseCurrency}`,
            400,
            'INVALID_CREDIT_ACCOUNT_CURRENCY'
          );
        }

        const quarantineIds = new Set(whRows.filter((w) => w.warehouseType === 'quarantine_claim').map((w) => w.id));

        if (layerRows.some((l) => quarantineIds.has(l.warehouseId))) {
          throw new DomainError('Cannot allocate landed cost onto quarantine claim layers', 400, 'QUARANTINE_LAYER_FORBIDDEN');
        }

        const prodIds = [...new Set(layerRows.map((l) => l.productId))];
        const prodRows = await tx
          .select({ id: products.id, name: products.name, defaultBusinessUnitId: products.defaultBusinessUnitId })
          .from(products)
          .where(and(eq(products.organizationId, organizationId), inArray(products.id, prodIds)));
        const prodById = new Map(prodRows.map((p) => [p.id, p]));
        const layerById = new Map(layerRows.map((l) => [l.id, l]));
        const exactMap = payload.exactChargesByLayerMajor
          ? Object.fromEntries(Object.entries(payload.exactChargesByLayerMajor).map(([id, val]) => [id, toMinor(val, baseDigits)]))
          : undefined;
        const basis = payload.allocationMethod === 'by_value' ? await originalCostByLayerTx(tx, layerRows) : undefined;
        const allocated = applyLandedCostAllocation(
          layerRows.map((l) => ({
            id: l.id,
            productId: l.productId,
            warehouseId: l.warehouseId,
            lotId: l.lotId ?? undefined,
            layerDate: l.layerDate,
            qtyIn: Number(l.qtyInBase),
            qtyRemaining: Number(l.qtyRemainingBase),
            unitCostMinor: l.unitCostMinor,
            originalCostMinor: basis?.get(l.id),
            landedCostPerUnitMinor: l.landedCostPerUnitMinor,
            remainingCostMinor: l.remainingCostMinor ?? undefined,
          })),
          totalChargesMinor,
          payload.allocationMethod,
          exactMap
        );

        const soldCosts = await allocateSoldCostTx(tx, allocated);
        const capitalized = allocated.allocations.filter(a => a.inventoryCapitalizedMinor > 0n).map(a => a.layerId);
        const units = await receivingUnitsTx(tx, capitalized);
        const voucherNo = await nextDocumentNumberTx(tx, organizationId, defaults.branchId, 'LND');
        const journalLines: JournalLineInput[] = [];
        const storedAllocations = [];

        for (const alloc of allocated.allocations) {
          const layer = layerById.get(alloc.layerId);

          if (!layer) {
            continue;
          }

          const prod = prodById.get(layer.productId);
          const unitId = units.get(layer.id) ?? prod?.defaultBusinessUnitId ?? undefined;
          const nextLanded = layer.landedCostPerUnitMinor + alloc.addedPerUnitMinor;
          const baseRem =
            layer.remainingCostMinor ??
            (BigInt(Math.round(Number(layer.qtyRemainingBase) * 10000)) * (layer.unitCostMinor + layer.landedCostPerUnitMinor) + 5000n) / 10000n;

          await tx
            .update(inventoryCostLayers)
            .set({ landedCostPerUnitMinor: nextLanded, remainingCostMinor: baseRem + alloc.inventoryCapitalizedMinor })
            .where(eq(inventoryCostLayers.id, layer.id));

          if (alloc.inventoryCapitalizedMinor > 0n) {
            journalLines.push({ accountCode: NOMINAL_CODES.STOCK, description: `${voucherNo} landed cost (${prod?.name ?? 'SKU'})`, debitBaseMinor: alloc.inventoryCapitalizedMinor, creditBaseMinor: 0n, businessUnitId: unitId, productId: layer.productId });
          }

          const sold = soldCosts.get(layer.id);

          for (const [businessUnitId, amount] of sold?.byUnit ?? []) {
            journalLines.push({ accountCode: NOMINAL_CODES.COGS, description: `${voucherNo} COGS catch-up (${prod?.name ?? 'SKU'})`, debitBaseMinor: amount, creditBaseMinor: 0n, businessUnitId, productId: layer.productId });
          }

          storedAllocations.push({
            layerId: layer.id,
            productId: layer.productId,
            allocatedTotalMinor: alloc.allocatedTotalMinor.toString(),
            addedPerUnitMinor: alloc.addedPerUnitMinor.toString(),
            inventoryCapitalizedMinor: alloc.inventoryCapitalizedMinor.toString(),
            cogsCatchupMinor: alloc.cogsCatchupMinor.toString(),
            cogsByConsumption: sold?.shares,
          });
        }

        journalLines.push({
          accountCode: creditAcct.code,
          description: `${voucherNo} landed cost offset (${payload.reference})`,
          debitBaseMinor: 0n,
          creditBaseMinor: totalChargesMinor,
          partyType: payload.supplierId ? 'supplier' : undefined,
          partyId: payload.supplierId,
          cashSettledAt: creditAcct.isBankOrCash ? `${payload.date}T00:00:00.000Z` : undefined,
        });

        const journal = await postJournalInTx(tx, {
          organizationId,
          branchId: defaults.branchId,
          actorId,
          voucherType: 'LND',
          voucherNo,
          entryDate: payload.date,
          reference: payload.reference,
          memo: payload.notes ?? `Landed Cost ${voucherNo}: ${payload.reference}`,
          lines: journalLines,
        });
        const normalizedBreakdown = payload.chargesBreakdown
          ? Object.fromEntries(Object.entries(payload.chargesBreakdown).map(([k, v]) => [k, String(v)]))
          : null;
        const [record] = await tx
          .insert(landedCosts)
          .values({
            organizationId, voucherNo, reference: payload.reference,
            shipmentRef: payload.shipmentRef?.trim() || null,
            date: payload.date,
            allocationMethod: payload.allocationMethod,
            totalChargesMinor,
            capitalizedMinor: allocated.totalCapitalizedMinor,
            cogsCatchupMinor: allocated.totalCogsCatchupMinor,
            targetCostLayerIds: uniqueIds,
            allocationsJson: storedAllocations,
            chargesBreakdownJson: normalizedBreakdown,
            creditAccountId: creditAcct.id,
            supplierId: payload.supplierId ?? null,
            lcId: payload.lcId ?? null,
            journalEntryId: journal.id,
            notes: payload.notes ?? null,
            createdBy: actorId,
          })
          .returning();

        await tx.insert(auditLogs).values({
          organizationId,
          actorId,
          eventType: 'post',
          entityType: 'landed_cost',
          entityId: record?.id,
          diffJson: { voucherNo, totalChargesMinor: totalChargesMinor.toString(), capitalizedMinor: allocated.totalCapitalizedMinor.toString(), cogsCatchupMinor: allocated.totalCogsCatchupMinor.toString() },
        });

        return {
          id: record?.id ?? '',
          voucherNo,
          totalCharges: minorToNumber(totalChargesMinor, baseDigits),
          capitalized: minorToNumber(allocated.totalCapitalizedMinor, baseDigits),
          cogsCatchup: minorToNumber(allocated.totalCogsCatchupMinor, baseDigits),
          allocationCount: storedAllocations.length,
        };
      },
    });

    return { landedCost: result, replayed };
  });
}
