import { createServer, type AddressInfo, type Socket } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPgDb, type Db } from '../src/db/index.js';

/** A tiny server that speaks just enough of the Postgres protocol, and can hang up in the middle of a query. */
const message = (type: string, body: Buffer = Buffer.alloc(0)) => {
  const head = Buffer.alloc(5);
  head.write(type);
  head.writeInt32BE(body.length + 4, 1);
  return Buffer.concat([head, body]);
};
const READY = message('Z', Buffer.from('I'));
const done = (tag: string) => Buffer.concat([message('C', Buffer.from(`${tag}\0`)), READY]);

let hangUps = 0;
let seen: string[] = [];
const server = createServer((socket: Socket) => {
  let started = false;
  socket.on('error', () => undefined);
  socket.on('data', (data) => {
    if (!started) {
      started = true;
      return void socket.write(Buffer.concat([message('R', Buffer.alloc(4)), READY]));
    }
    if (String.fromCharCode(data[0]!) !== 'Q') return;
    const sql = data.subarray(5, data.indexOf(0, 5)).toString();
    seen.push(sql);
    if (hangUps > 0) {
      hangUps--;
      return void socket.destroy();
    }
    socket.write(done(sql.split(' ')[0]!));
  });
});

let db: Db;
beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  db = createPgDb(`postgresql://user:pass@127.0.0.1:${(server.address() as AddressInfo).port}/db`);
});
afterAll(async () => {
  await db.close();
  server.close();
});
const lose = (connections: number) => {
  hangUps = connections;
  seen = [];
};

describe('a lost database connection', () => {
  it('is replaced for a read', async () => {
    lose(1);
    await expect(db.query('SELECT 1')).resolves.toEqual([]);
    expect(seen).toEqual(['SELECT 1', 'SELECT 1']);
  });
  it('is replaced before a transaction starts', async () => {
    lose(2);
    await db.tx((q) => q.query('INSERT x'));
    expect(seen).toEqual(['BEGIN', 'BEGIN', 'BEGIN', 'INSERT x', 'COMMIT']);
  });
  it('in the middle of a transaction is an error, not a crash, and is not repeated', async () => {
    lose(0);
    await expect(db.tx(async (q) => {
      lose(1);
      await q.query('INSERT x');
    })).rejects.toThrow();
    expect(seen).toEqual(['INSERT x']);
  });
  it('never repeats a write, which may already be saved', async () => {
    lose(1);
    await expect(db.query('INSERT x')).rejects.toThrow();
    expect(seen).toEqual(['INSERT x']);
  });
  it('gives up after three tries', async () => {
    lose(5);
    await expect(db.query('SELECT 1')).rejects.toThrow();
    expect(seen).toHaveLength(3);
    lose(0);
  });
});
