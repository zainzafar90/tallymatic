import { describe, expect, it } from 'vitest';
import { addDaysIso } from '@tezaccount/accounting-core';
import { assemblyJobs, stockLots, withTenantTx } from '@tezaccount/db';
import { eq } from 'drizzle-orm';
import { runAssemblyJob } from '../modules/manufacturing/assembly-job.service.js';
import { getManufacturingOverview } from '../modules/manufacturing/manufacturing.query.js';
import { assertTenantInvariants } from './tenant-invariants.oracle.js';
import { db, shop, today } from './workflow-shop.fixture.js';

async function createRecipe() {
  const store = await shop();
  const { request, line, past } = store;
  const item = await request('masters/products', {
    code: 'KIT', name: 'Kit', productType: 'stock', purchaseCostMajor: '500', salePriceMajor: '750',
  });
  const { product } = await item.json() as { product: { id: string } };
  const recipe = await request('manufacturing/boms', {
    code: 'BOM-KIT', name: 'Display kit', finishedProductId: product.id,
    components: [{ productId: line.productId, qtyPerBatch: 1 }],
  });
  const { bom } = await recipe.json() as { bom: { id: string } };
  const input = { bomId: bom.id, qtyProduced: 2, actualWastageQty: 1, jobDate: past, notes: 'Batch A', lotCode: 'A1' };

  return { ...store, input, path: 'manufacturing/assembly-jobs' };
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Assembly completion', () => {
  it('persists output and wastage once and applies current cost visibility on replay', async () => {
    const { request, orgId, line, path, input } = await createRecipe();
    const key = crypto.randomUUID();

    for (const bad of [{ jobDate: addDaysIso(today, 1) }, { qtyProduced: 1.00001 }, { actualWastageQty: 0.00001 }]) {
      expect((await request(path, { ...input, ...bad })).status).toBe(400);
    }

    const result = await request(path, input, key);

    expect(result.status, await result.clone().text()).toBe(201);
    expect(await result.json()).toMatchObject({ assemblyJob: { totalCost: 400, unitCost: 200, wastageLoss: 200 } });
    const [job] = await withTenantTx(db, orgId, tx => tx.select().from(assemblyJobs));

    if (!job?.createdBy) {
      throw new Error('Missing Assembly Job');
    }

    const actor = { actorRole: 'clerk' as const, actorId: job.createdBy, hideCostAndMargin: true };
    const replay = await runAssemblyJob(db, { organizationId: orgId, actor, idempotencyKey: key, ...input });

    expect(replay).toMatchObject({ replayed: true, assemblyJob: { totalCost: 0, unitCost: 0, wastageLoss: 0 } });

    for (const override of [{ laborCostMajorOverride: '1000' }, { overheadCostMajorOverride: '1' }]) {
      await expect(runAssemblyJob(db, {
        organizationId: orgId, actor, idempotencyKey: crypto.randomUUID(), ...input, ...override,
      })).rejects.toThrow('not permitted');
    }

    const overview = await getManufacturingOverview(db, orgId, actor);
    const remaining = await withTenantTx(db, orgId, tx => tx.select({ qty: stockLots.qtyRemainingBase }).from(stockLots)
      .where(eq(stockLots.productId, line.productId)));

    expect(remaining).toEqual([{ qty: '9.0000' }]);
    expect(overview.assemblyJobs).toMatchObject([{
      lotCode: input.lotCode, jobDate: input.jobDate, notes: input.notes, actualWastageQty: 1, qtyProduced: 2, totalCost: 0,
    }]);
    await assertTenantInvariants(db, orgId, 'assembly with wastage');
  });

  it('counts all jobs, landed charges and open exposure outside the latest 40 documents', async () => {
    const { request, supplierId, path, input, orgId } = await createRecipe();

    for (let index = 1; index <= 41; index++) {
      const reference = 'BATCH-' + index;
      const result = await request(path, { ...input, qtyProduced: 0.1, actualWastageQty: 0, lotCode: reference });
      const { assemblyJob } = await result.json() as { assemblyJob: { outputLayerId: string } };
      const landed = await request('manufacturing/landed-costs', {
        date: today, reference, totalChargesMajor: '1', targetCostLayerIds: [assemblyJob.outputLayerId],
      });
      const lc = await request('manufacturing/lcs', {
        lcNumber: 'LC-' + index, supplierId, currencyCode: 'USD', amountMajor: '10', exchangeRate: 280,
        openDate: today, maturityDate: addDaysIso(today, 20),
      });

      expect(landed.status, await landed.clone().text()).toBe(201);
      expect(lc.status, await lc.clone().text()).toBe(201);
    }

    const overview = await getManufacturingOverview(db, orgId);

    expect(overview.assemblyJobs).toHaveLength(40);
    expect(overview.landedCosts).toHaveLength(40);
    expect(overview.lettersOfCredit).toHaveLength(40);
    expect(overview.summary).toMatchObject({ assemblyJobCount: 41, totalLandedCharges: 41, openLcExposureBase: 114800 });
    await assertTenantInvariants(db, orgId, 'assembly summary');
  }, 30000);
});
