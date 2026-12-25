import { randomBytes } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import request from 'supertest';
import type { Llm, LlmReply, LlmRequest, ToolCall } from '../src/agent/llm.js';
import { createApp } from '../src/app.js';
import { createCtx, type Ctx } from '../src/context.js';
import { createPgDb, type Db, type Queryable } from '../src/db/index.js';
import { migrate } from '../src/db/migrate.js';
import { seed } from '../src/db/seed.js';

/** Real Postgres compiled to WebAssembly, so tests need no database server. */
async function createLiteDb(): Promise<Db> {
  const lite = await PGlite.create();
  const wrap = (c: Pick<PGlite, 'query'>): Queryable => ({
    query: async <T>(sql: string, params?: unknown[]) => (await c.query<T>(sql, params)).rows,
  });
  return {
    ...wrap(lite),
    tx: (fn) => lite.transaction((t) => fn(wrap(t as unknown as PGlite))),
    exec: async (sql) => void (await lite.exec(sql)),
    close: () => lite.close(),
  };
}

/** Set TEST_DATABASE_URL to run the same tests on a real server, each file in its own schema. */
async function createServerDb(url: string): Promise<Db> {
  const schema = `test_${randomBytes(6).toString('hex')}`;
  const admin = createPgDb(url);
  await admin.exec(`CREATE SCHEMA ${schema}`);
  const db = createPgDb(url, { options: `-c search_path=${schema}` });
  return {
    ...db,
    close: async () => {
      await db.close();
      await admin.exec(`DROP SCHEMA ${schema} CASCADE`);
      await admin.close();
    },
  };
}

type Step = string | [tool: string, args: object][] | Error;

/** Plays a script instead of thinking: a string is an answer, a list is tool calls, an Error is a failure. */
export class FakeLlm implements Llm {
  private steps: Step[] = [];
  requests: LlmRequest[] = [];
  script(...steps: Step[]) {
    this.steps = steps;
    this.requests = [];
  }
  /** The system prompt of the latest call. */
  get prompt() { return this.requests.at(-1)!.messages[0]!.content!; }
  get unused() { return this.steps.length; }

  async complete(req: LlmRequest): Promise<LlmReply> {
    this.requests.push({ ...req, messages: [...req.messages] });
    const step = this.steps.shift();
    if (step === undefined) throw new Error('The agent called the model more often than the test expected');
    if (step instanceof Error) throw step;
    const usage = { input: 100, output: 10 };
    if (typeof step === 'string') {
      req.onText?.(step);
      return { message: { role: 'assistant', content: step }, usage, model: 'fake' };
    }
    const tool_calls: ToolCall[] = step.map(([name, args], i) =>
      ({ id: `c${i}`, type: 'function', function: { name, arguments: JSON.stringify(args) } }));
    return { message: { role: 'assistant', content: null, tool_calls }, usage, model: 'fake' };
  }
}

/** Reads a server-sent event answer into a list. */
export const readEvents = <T>(text: string): T[] =>
  text.split('\n').filter((l) => l.startsWith('data: ')).map((l) => JSON.parse(l.slice(6)) as T);

export async function setup() {
  const url = process.env.TEST_DATABASE_URL;
  const db = url ? await createServerDb(url) : await createLiteDb();
  await migrate(db);
  await seed(db);
  let offset = 0;
  const ctx: Ctx = createCtx(db, { now: () => new Date(Date.now() + offset), simSpeed: 1, confirmationTtlMinutes: 10 });
  const llm = new FakeLlm();
  const app = createApp(ctx, llm);
  return {
    db, ctx, app, llm,
    /** Moves the clock forward. */
    skip: (minutes: number) => void (offset += minutes * 60_000),
    /** A fresh user through the public contract endpoint, plus a small client that sends the token. */
    async user(profile: Record<string, unknown> = {}) {
      const res = await request(app).post('/api/eval/token')
        .send({ diet: 'nonveg', allergens: [], city: 'Bengaluru', ...profile });
      if (res.status !== 200) throw new Error(JSON.stringify(res.body));
      return client(app, res.body.token);
    },
  };
}

export type App = ReturnType<typeof createApp>;
export function client(app: App, token: string) {
  const auth = { Authorization: `Bearer ${token}` };
  return {
    token,
    get: (path: string, query: object = {}) => request(app).get(path).query(query).set(auth),
    post: (path: string, body: object = {}) => request(app).post(path).set(auth).send(body),
    patch: (path: string, body: object) => request(app).patch(path).set(auth).send(body),
    del: (path: string) => request(app).delete(path).set(auth),
    add: (dish_id: string, quantity = 1, extra: object = {}) =>
      request(app).post('/api/cart/items').set(auth).send({ dish_id, quantity, ...extra }),
    preview: async (body: object = {}) =>
      (await request(app).post('/api/orders/preview').set(auth).send(body)).body as {
        confirmation_id: string; over_budget_by: number; needs_extra_confirmation: boolean; warnings: string[];
        cart: { total: number; over_budget: boolean };
      },
    place: (confirmation_id: string, extra: object = {}) =>
      request(app).post('/api/orders').set(auth).send({ confirmation_id, ...extra }),
  };
}
export type Client = ReturnType<typeof client>;
