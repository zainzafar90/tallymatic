import { and, asc, eq, inArray, sql, TransactionRollbackError } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { categories, createDb, products, withTenantTx } from '@tezaccount/db';
import { loadApiConfig } from '../config/env.js';
import { resolveCategorySubtreeIdsTx } from '../modules/masters/category-tree.helper.js';
import { bootstrapTenantOrg } from '../modules/tenant/bootstrap-tenant.js';

interface ExplainRow {
  Plan: { 'Actual Rows': number };
  'Execution Time': number;
}

describe.skipIf(!process.env.RUN_PG_TESTS)('Category filters on a populated catalog', () => {
  it('executes root, intermediate and leaf Product queries with the real subtree resolver under RLS', async () => {
    const config = loadApiConfig();
    const slug = 'plans-' + crypto.randomUUID().slice(0, 12);
    const { org } = await bootstrapTenantOrg(createDb(config.databaseAdminUrl), { name: slug, slug });
    const db = createDb(config.databaseUrl);
    const organizationId = org.id;
    const root = crypto.randomUUID();
    const middle = crypto.randomUUID();
    const leaf = crypto.randomUUID();
    const cases = [
      { id: root, count: 2000, nodes: 3 },
      { id: middle, count: 400, nodes: 2 },
      { id: leaf, count: 20, nodes: 1 },
    ];

    await expect(withTenantTx(db, organizationId, async tx => {
      await tx.insert(categories).values({ organizationId, id: root, name: 'Mobile' });
      await tx.insert(categories).values({ organizationId, id: middle, name: 'Display', parentId: root });
      await tx.insert(categories).values({ organizationId, id: leaf, name: 'Original', parentId: middle });
      await tx.execute(sql`
        INSERT INTO products (organization_id, code, name, category_id)
        SELECT ${organizationId}, 'sku-' || i, 'Product ' || i,
          CASE WHEN i % 1000 = 0 THEN ${leaf}::uuid
               WHEN i % 50 = 0 THEN ${middle}::uuid
               WHEN i % 10 = 0 THEN ${root}::uuid END
        FROM generate_series(1, 20000) AS i
      `);

      for (const example of cases) {
        const ids = await resolveCategorySubtreeIdsTx(tx, organizationId, [example.id]);

        expect(ids).toHaveLength(example.nodes);
        const query = tx.select().from(products)
          .where(and(eq(products.organizationId, organizationId), eq(products.status, 'active'), inArray(products.categoryId, ids)))
          .orderBy(asc(products.name), asc(products.id));
        const result = await tx.execute(sql`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${query.getSQL()}`);
        const [row] = result.rows[0]?.['QUERY PLAN'] as ExplainRow[];

        expect(row?.Plan['Actual Rows']).toBe(example.count);
        expect(row?.['Execution Time']).toBeGreaterThanOrEqual(0);
      }

      tx.rollback();
    })).rejects.toBeInstanceOf(TransactionRollbackError);
  }, 30000);
});
