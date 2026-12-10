import { eq, like } from 'drizzle-orm';
import { branches, warehouses, type TezAccountTx } from '@tezaccount/db';

const CODE_MAX = 32;

function pickFreeCode(base: string, suffix: string, taken: Set<string>): string {
  const stem = base.slice(0, CODE_MAX - suffix.length - 3);
  let candidate = `${stem}${suffix}`;

  for (let n = 2; taken.has(candidate); n += 1) {
    candidate = `${stem}${suffix}${n}`;
  }

  return candidate;
}

export async function createBranchWarehousesTx(
  tx: TezAccountTx,
  organizationId: string,
  branch: { id: string; code: string; name: string }
): Promise<string> {
  const existing = await tx
    .select({ code: warehouses.code })
    .from(warehouses)
    .where(like(warehouses.code, `${branch.code.slice(0, 20)}%`));
  const taken = new Set(existing.map((row) => row.code));
  const stockCode = pickFreeCode(branch.code, '-STK', taken);

  taken.add(stockCode);

  const claimCode = pickFreeCode(branch.code, '-CLM', taken);
  const [stock] = await tx
    .insert(warehouses)
    .values([
      { organizationId, branchId: branch.id, code: stockCode, name: `${branch.name} Stock`, warehouseType: 'standard' },
      { organizationId, branchId: branch.id, code: claimCode, name: `${branch.name} Claim Stock`, warehouseType: 'quarantine_claim' },
    ])
    .returning({ id: warehouses.id });

  if (!stock) {
    throw new Error('Branch warehouse insert returned no rows');
  }

  await tx.update(branches).set({ posDefaultsJson: { defaultWarehouseId: stock.id } }).where(eq(branches.id, branch.id));

  return stock.id;
}
