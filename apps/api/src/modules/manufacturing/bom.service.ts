import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { and, eq, inArray } from 'drizzle-orm';
import { explodeBomLeafComponents, type BomGraphNode } from '@tezaccount/accounting-core';
import { auditLogs, boms, products, withTenantTx, type TezAccountDb } from '@tezaccount/db';
import { pctToBps, type CreateBomInput } from '@tezaccount/shared';
import { DomainError, NotFoundError } from '../../infra/errors.js';
import { resolveMoneyMinor } from '../tranches/tranche-plan.js';

export async function createBom(
  db: TezAccountDb,
  input: CreateBomInput & { organizationId: string; actorId?: string }
) {
  return withTenantTx(db, input.organizationId, async (tx) => {
    const productIds = [...new Set([input.finishedProductId, ...input.components.map((c) => c.productId)])];
    const [prodRows, existingBoms] = await Promise.all([
      tx
        .select({ id: products.id, name: products.name })
        .from(products)
        .where(and(eq(products.organizationId, input.organizationId), inArray(products.id, productIds))),
      tx.select().from(boms).where(eq(boms.organizationId, input.organizationId)),
    ]);

    if (prodRows.length !== productIds.length) {
      throw new NotFoundError('Finished product or one of the BOM component products was not found');
    }

    const bomMap = new Map<string, BomGraphNode>(
      existingBoms.map((b) => [
        b.id,
        {
          id: b.id,
          finishedProductId: b.finishedProductId,
          yieldQtyBase: Number(b.yieldQtyBase),
          components: b.componentsJson,
        },
      ])
    );

    const normalizedComponents = input.components.map((c) => {
      if (c.subBomId && !bomMap.has(c.subBomId)) {
        throw new NotFoundError(`Referenced sub-BOM not found: ${c.subBomId}`);
      }

      if (!c.subBomId && c.productId === input.finishedProductId) {
        throw new DomainError('A BOM cannot list its own finished product as a raw component', 400, 'SELF_BOM_COMPONENT');
      }

      return {
        productId: c.productId,
        qtyPerBatch: c.qtyPerBatch,
        subBomId: c.subBomId,
        wastageBps: pctToBps(c.wastagePct ?? 0),
      };
    });

    /* Validate DAG acyclicity before saving */
    const tempId = 'new-bom-preview';

    bomMap.set(tempId, {
      id: tempId,
      finishedProductId: input.finishedProductId,
      yieldQtyBase: input.yieldQtyBase,
      components: normalizedComponents,
    });
    explodeBomLeafComponents(tempId, bomMap, input.yieldQtyBase);

    const { baseDigits } = await resolveOrgBaseCurrencyTx(tx, input.organizationId);
    const laborCostMinor =
      input.laborCostMinor !== undefined || input.laborCostMajor !== undefined
        ? resolveMoneyMinor(input.laborCostMinor, input.laborCostMajor, 'labor cost', baseDigits)
        : 0n;
    const overheadCostMinor =
      input.overheadCostMinor !== undefined || input.overheadCostMajor !== undefined
        ? resolveMoneyMinor(input.overheadCostMinor, input.overheadCostMajor, 'overhead cost', baseDigits)
        : 0n;

    const [created] = await tx
      .insert(boms)
      .values({
        organizationId: input.organizationId,
        code: input.code.toUpperCase(),
        name: input.name,
        finishedProductId: input.finishedProductId,
        yieldQtyBase: input.yieldQtyBase.toFixed(4),
        componentsJson: normalizedComponents,
        laborCostMinor,
        overheadCostMinor,
        expectedWastageBps: pctToBps(input.expectedWastagePct ?? 0),
        status: 'active',
      })
      .returning();

    if (!created) {
      throw new DomainError('Failed to create BOM', 500, 'BOM_CREATE_FAILED');
    }

    await tx.insert(auditLogs).values({
      organizationId: input.organizationId,
      actorId: input.actorId,
      eventType: 'create',
      entityType: 'bom',
      entityId: created.id,
      diffJson: { code: created.code, components: normalizedComponents.length },
    });

    return {
      bom: {
        id: created.id,
        code: created.code,
        name: created.name,
        finishedProductId: created.finishedProductId,
        yieldQtyBase: Number(created.yieldQtyBase),
      },
    };
  });
}
