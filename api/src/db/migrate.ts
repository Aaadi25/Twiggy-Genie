import { readdir, readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { config } from '../config.js';
import { createPgDb, type Db } from './index.js';

const DIR = new URL('../../migrations/', import.meta.url);

/** Applies new .sql files in name order. Safe to run again. */
export async function migrate(db: Db): Promise<string[]> {
  await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
  const done = new Set((await db.query<{ name: string }>('SELECT name FROM schema_migrations')).map((r) => r.name));
  const pending = (await readdir(DIR)).filter((f) => f.endsWith('.sql') && !done.has(f)).sort();
  for (const name of pending) {
    const sql = await readFile(new URL(name, DIR), 'utf8');
    await db.exec(`BEGIN;\n${sql}\nINSERT INTO schema_migrations(name) VALUES ('${name}');\nCOMMIT;`);
  }
  return pending;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const db = createPgDb(config.directUrl);
  try {
    const applied = await migrate(db);
    console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Database is already up to date.');
  } finally {
    await db.close();
  }
}
