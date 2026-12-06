import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import { Pool } from 'pg';
import * as schema from './schema/index.js';

export type TallymaticDb = NodePgDatabase<typeof schema>;
export type TallymaticTx = Parameters<Parameters<TallymaticDb['transaction']>[0]>[0];

export function createPgPool(connectionString = process.env.DATABASE_URL): Pool {
  if (!connectionString) {
    throw new Error('DATABASE_URL is not configured');
  }
  return new Pool({ connectionString });
}

export function createDb(connectionString = process.env.DATABASE_URL): TallymaticDb {
  return drizzle(createPgPool(connectionString), { schema });
}

/* Sets PostgreSQL transaction-local RLS tenant variable */
export async function withTenantTx<T>(
  db: TallymaticDb,
  organizationId: string,
  fn: (tx: TallymaticTx) => Promise<T>
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.current_org_id', ${organizationId}, true)`);
    return fn(tx);
  });
}
