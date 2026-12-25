import pg from 'pg';

export interface Queryable {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
}

export interface Db extends Queryable {
  /** Runs fn in one transaction: commits if it returns, rolls back if it throws. */
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  /** Runs a multi-statement SQL script. */
  exec(sql: string): Promise<void>;
  close(): Promise<void>;
}

/** Neon's copied URL may carry channel_binding, which some networks and poolers reject. */
export function cleanUrl(raw: string): string {
  const url = new URL(raw.trim());
  url.searchParams.delete('channel_binding');
  // Neon has publicly trusted certificates, so ask pg for full verification explicitly.
  if (url.searchParams.get('sslmode') === 'require') url.searchParams.set('sslmode', 'verify-full');
  return url.toString();
}

export function createPgDb(url: string | undefined, options: pg.PoolConfig = {}): Db {
  if (!url) throw new Error('DATABASE_URL is not set. Copy api/.env.example to api/.env and fill it in.');
  const pool = new pg.Pool({ connectionString: cleanUrl(url), max: 8, connectionTimeoutMillis: 15_000, ...options });
  // Neon closes idle connections when it scales to zero. Without a listener that would crash the process.
  pool.on('error', (err) => console.warn(`Idle database connection closed: ${err.message}`));

  return {
    query: async <T>(sql: string, params?: unknown[]) => (await pool.query(sql, params)).rows as T[],
    exec: async (sql) => void (await pool.query(sql)),
    close: () => pool.end(),
    async tx(fn) {
      const client = await pool.connect();
      let broken: Error | undefined;
      try {
        await client.query('BEGIN');
        const result = await fn({
          query: async <T>(sql: string, params?: unknown[]) => (await client.query(sql, params)).rows as T[],
        });
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch((e: Error) => (broken = e));
        throw err;
      } finally {
        client.release(broken);
      }
    },
  };
}
