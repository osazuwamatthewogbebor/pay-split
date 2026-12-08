import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { Pool } from 'pg';
import * as schema from './schema/index.js';

export type AppDatabase = NodePgDatabase<typeof schema>;
export type DbTx = Parameters<Parameters<AppDatabase['transaction']>[0]>[0];

export function createDatabase(pool: Pool): AppDatabase {
  return drizzle(pool, { schema });
}
