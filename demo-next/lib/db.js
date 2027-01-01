import pg from 'pg';
import { drizzle } from 'drizzle-orm/node-postgres';
import { databaseUrl } from './database-url.js';

function createPool() {
  const pool = new pg.Pool({ connectionString: databaseUrl(), connectionTimeoutMillis: 2000 });
  pool.on('error', (error) => console.error('Idle demo database connection failed', error.code));
  return pool;
}

// Reuse the pool across development reloads and server bundles.
const pool = globalThis.feelDemoNextPool ??= createPool();
export const db = drizzle(pool);
