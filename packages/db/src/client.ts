import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import { Pool } from 'pg';
import * as schema from './schema/index.js';

export type TezAccountDb = NodePgDatabase<typeof schema>;
export type TezAccountTx = Parameters<Parameters<TezAccountDb['transaction']>[0]>[0];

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
  });
}

export function createDb(connectionString: string): TezAccountDb {
  return drizzle(createPgPool(connectionString), { schema });
}

export interface TenantTxOptions {
  isolationLevel?: 'read committed' | 'repeatable read' | 'serializable';
  accessMode?: 'read only' | 'read write';
}

/* Sets PostgreSQL transaction-local RLS tenant variable */
export async function withTenantTx<T>(
  db: TezAccountDb,
  organizationId: string,
  fn: (tx: TezAccountTx) => Promise<T>,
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
