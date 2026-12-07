import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import { Pool } from 'pg';
import * as schema from './schema/index.js';

export type TallymaticDb = NodePgDatabase<typeof schema>;
export type TallymaticTx = Parameters<Parameters<TallymaticDb['transaction']>[0]>[0];

export function createPgPool(connectionString: string): Pool {
  if (!connectionString) {
    throw new Error('DATABASE_URL is not configured');
  }

  return new Pool({
    connectionString,
    max: 25,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    statement_timeout: 60_000,
    idle_in_transaction_session_timeout: 60_000,
    options: '-c transaction_timeout=300000',
  });
}

export function createDb(connectionString: string): TallymaticDb {
  return drizzle(createPgPool(connectionString), { schema });
}

export interface TenantTxOptions {
  isolationLevel?: 'read committed' | 'repeatable read' | 'serializable';
  accessMode?: 'read only' | 'read write';
}

/* Sets PostgreSQL transaction-local RLS tenant variable */
export async function withTenantTx<T>(
  db: TallymaticDb,
  organizationId: string,
  fn: (tx: TallymaticTx) => Promise<T>,
  options?: TenantTxOptions
): Promise<T> {
  return db.transaction(
    async (tx) => {
      await tx.execute(sql`SELECT set_config('app.current_org_id', ${organizationId}, true)`);

      return fn(tx);
    },
    options
  );
}
