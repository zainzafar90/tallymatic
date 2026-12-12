import { resolveOrgBaseCurrencyTx } from '../fx/fx-context.helper.js';
import { and, eq } from 'drizzle-orm';
import { assemblyJobs as job, journalEntries as entry, products, type TezAccountTx } from '@tezaccount/db';
import { minorStringToBigInt, minorToNumber, toMinor } from '@tezaccount/shared';
import { reportProductFilterTx } from './report-product-filter.js';
import { operationJournals } from './operation-journals.js';
import { groupRows, reportPeriod, reportTable, sumMinor } from './report-table.js';
import type { ReportRunRequest } from './report-types.js';

const jobColumns = [{ key: 'jobNo', label: 'Job #' }, { key: 'date', label: 'Date' }];
const productColumns = [{ key: 'code', label: 'Code' }, { key: 'product', label: 'Product' }];
const costColumns = [
  { key: 'qtyProduced', label: 'Produced Qty', type: 'number' }, { key: 'materialCost', label: 'Materials', type: 'number' },
  { key: 'labor', label: 'Labor', type: 'number' }, { key: 'overhead', label: 'Overhead', type: 'number' },
  { key: 'loss', label: 'Wastage Loss', type: 'number' }, { key: 'totalCost', label: 'Total Cost', type: 'number' },
] as const;

async function loadJobs(tx: TezAccountTx, req: ReportRunRequest) {
  return tx.select({ job, entryId: entry.id, finishedProduct: products.name, code: products.code }).from(job)
    .innerJoin(entry, and(eq(entry.id, job.journalEntryId), eq(entry.organizationId, req.organizationId), eq(entry.status, 'posted')))
    .innerJoin(products, and(eq(products.id, job.finishedProductId), eq(products.organizationId, req.organizationId)))
    .where(and(
      eq(job.organizationId, req.organizationId), reportPeriod(job.jobDate, req), eq(job.status, 'completed'),
      req.branchId ? eq(job.branchId, req.branchId) : undefined,
      await reportProductFilterTx(tx, req)
    )).orderBy(job.jobDate, job.jobNumber);
}

type Jobs = Awaited<ReturnType<typeof loadJobs>>;

function costTotals(group: Jobs, baseDigits: number) {
  return {
    qtyProduced: sumMinor(group, r => toMinor(r.job.qtyProducedBase, 4), 4),
    materialCost: sumMinor(group, r => r.job.materialCostMinor, baseDigits), labor: sumMinor(group, r => r.job.laborCostMinor, baseDigits),
    overhead: sumMinor(group, r => r.job.overheadCostMinor, baseDigits), loss: sumMinor(group, r => r.job.wastageLossMinor, baseDigits),
    totalCost: sumMinor(group, r => r.job.totalCostMinor, baseDigits),
  };
}

async function assemblyProducts(tx: TezAccountTx, req: ReportRunRequest, variant: string, jobs: Jobs, baseDigits: number) {
  const costing = variant === 'assembly_components';
  const filter = costing ? undefined : await reportProductFilterTx(tx, req);
  const items = await tx.select({
    id: products.id, name: products.name, code: products.code,
  }).from(products).where(and(eq(products.organizationId, req.organizationId), filter));
  const byId = new Map(items.map(p => [p.id, p]));
  const lines = jobs.flatMap(({ job: j, finishedProduct }) => {
    const data = { jobNo: j.jobNumber, date: j.jobDate, finishedProduct };
    const components = j.consumedComponentsJson.map(c => ({
      ...data, id: c.productId, produced: 0n, consumed: toMinor(c.qtyBase, 4), cost: minorStringToBigInt(c.totalCostMinor),
    }));

    if (!costing && req.movementType !== 'consumed') {
      components.push({
        ...data, id: j.finishedProductId, produced: toMinor(j.qtyProducedBase, 4), consumed: 0n, cost: j.totalCostMinor,
      });
    }

    return components.filter(c => {
      if (costing) {
        return true;
      }

      return (req.movementType !== 'produced' || c.produced > 0n) && (!filter || byId.has(c.id));
    });
  });
  const item = (id: string) => ({ code: byId.get(id)?.code ?? null, product: byId.get(id)?.name ?? null });

  if (costing) {
    lines.sort((a, b) => a.finishedProduct.localeCompare(b.finishedProduct));

    return reportTable(req, [
      { key: 'finishedProduct', label: 'Finished Product' }, ...jobColumns, ...productColumns,
      { key: 'consumed', label: 'Consumed Qty', type: 'number' }, { key: 'cost', label: 'Component Cost', type: 'number' },
    ], lines.map(l => ({
      finishedProduct: l.finishedProduct, jobNo: l.jobNo, date: l.date, ...item(l.id),
      consumed: minorToNumber(l.consumed, 4), cost: minorToNumber(l.cost, baseDigits),
    })), { jobs: jobs.length, total: sumMinor(lines, l => l.cost, baseDigits) });
  }

  const summary = variant === 'assembly_quantities_by_product';
  const groups = summary ? groupRows(lines, l => l.id) : lines.map(l => [l] as const);
  const rows = groups.map(g => {
    const { jobNo, date, id } = g[0];
    const group = [...g];

    return {
      ...summary ? {} : { jobNo, date }, ...item(id), consumed: sumMinor(group, l => l.consumed, 4),
      produced: sumMinor(group, l => l.produced, 4), net: sumMinor(group, l => l.produced - l.consumed, 4),
    };
  });

  return reportTable(req, [
    ...summary ? [] : jobColumns, ...productColumns,
    { key: 'consumed', label: 'Consumed Qty', type: 'number' }, { key: 'produced', label: 'Produced Qty', type: 'number' },
    { key: 'net', label: 'Net Qty', type: 'number' },
  ], rows, { count: rows.length });
}

export async function runAssemblyReport(tx: TezAccountTx, req: ReportRunRequest, variant: string) {
  const { baseDigits } = await resolveOrgBaseCurrencyTx(tx, req.organizationId);
  const movement = variant.startsWith('assembly_quantities');
  const jobs = await loadJobs(tx, movement ? { ...req, categoryId: undefined, productId: undefined } : req);

  if (movement || variant === 'assembly_components') {
    return assemblyProducts(tx, req, variant, jobs, baseDigits);
  }

  if (variant === 'assembly_nominals') {
    return operationJournals(tx, req, new Map(jobs.map(j => [j.entryId, j.job.jobNumber + ' · ' + j.finishedProduct])), baseDigits);
  }

  const totals = { jobs: jobs.length, total: sumMinor(jobs, r => r.job.totalCostMinor, baseDigits) };

  if (variant === 'assembly_costs_daily' || variant === 'assembly_costs_by_product') {
    const daily = variant === 'assembly_costs_daily';
    const groups = groupRows(jobs, r => daily ? r.job.jobDate : r.job.finishedProductId);

    return reportTable(req, [
      ...daily ? [{ key: 'date', label: 'Date' }] : productColumns, { key: 'count', label: 'Jobs', type: 'number' }, ...costColumns,
    ], groups.map(g => ({
      ...daily ? { date: g[0].job.jobDate } : { code: g[0].code, product: g[0].finishedProduct }, count: g.length, ...costTotals(g, baseDigits),
    })), totals);
  }

  return reportTable(req, [
    ...jobColumns, { key: 'finishedProduct', label: 'Finished Product' }, ...costColumns,
    { key: 'unitCost', label: 'Unit Cost', type: 'number' }, { key: 'status', label: 'Status' },
  ], jobs.map(j => ({
    jobNo: j.job.jobNumber, date: j.job.jobDate, finishedProduct: j.finishedProduct, ...costTotals([j], baseDigits),
    unitCost: minorToNumber(j.job.unitCostMinor, baseDigits), status: j.job.status,
  })), totals);
}
