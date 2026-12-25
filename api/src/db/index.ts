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

/** The connection itself broke, as opposed to a mistake in the SQL. */
const isConnectionError = (err: unknown) => {
  const { code = '', message = '' } = err as { code?: string; message?: string };
  return /^(ECONNRESET|ECONNREFUSED|EPIPE|ETIMEDOUT|57P01|57P02|57P03|08\w{3})$/.test(code)
    || /connection terminated|connection error|not queryable/i.test(message);
};

/** Pooled connections can be dead without the pool knowing it: the database slept, or the network changed. */
async function retryLost<T>(run: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (err) {
      if (attempt >= 3 || !isConnectionError(err)) throw err;
      console.warn(`Database connection lost, trying again: ${(err as Error).message}`);
    }
  }
}

export function createPgDb(url: string | undefined, options: pg.PoolConfig = {}): Db {
  if (!url) throw new Error('DATABASE_URL is not set. Copy api/.env.example to api/.env and fill it in.');
  const pool = new pg.Pool({
    connectionString: cleanUrl(url), max: 8, connectionTimeoutMillis: 15_000, keepAlive: true, query_timeout: 60_000, ...options,
  });
  // Neon closes idle connections when it scales to zero. Without a listener that would crash the process.
  pool.on('error', (err) => console.warn(`Idle database connection closed: ${err.message}`));

  // The pool stops listening while a client is in use, and an error without a listener ends the process.
  // The query that was running rejects as well, so nothing is hidden by ignoring the event.
  const ignore = () => undefined;
  const release = (client: pg.PoolClient, err?: Error) => {
    if (!err) client.off('error', ignore);
    client.release(err);
  };

  return {
    async query<T>(sql: string, params?: unknown[]) {
      const run = async () => (await pool.query(sql, params)).rows as T[];
      // Only a plain read is safe to repeat: a write may have been saved before the connection broke.
      return /^\s*SELECT\b/i.test(sql) ? retryLost(run) : run();
    },
    exec: async (sql) => void (await pool.query(sql)),
    close: () => pool.end(),
    async tx(fn) {
      // Nothing has happened before BEGIN succeeds, so a dead connection can be swapped for a new one.
      const client = await retryLost(async () => {
        const c = await pool.connect();
        c.on('error', ignore);
        try {
          await c.query('BEGIN');
          return c;
        } catch (err) {
          release(c, err as Error);
          throw err;
        }
      });
      let broken: Error | undefined;
      try {
        const result = await fn({
          query: async <T>(sql: string, params?: unknown[]) => (await client.query(sql, params)).rows as T[],
        });
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK').catch((e: Error) => (broken = e));
        throw err;
      } finally {
        release(client, broken);
      }
    },
  };
}
