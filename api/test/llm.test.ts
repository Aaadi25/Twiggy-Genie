import { describe, expect, it } from 'vitest';
import { createProvider, readRetryDelay, withFallback, type Llm, type ProviderOptions } from '../src/agent/llm.js';

const sse = (...chunks: object[]) => chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join('') + 'data: [DONE]\n\n';
const text = (content: string) => ({ choices: [{ delta: { content } }] });
const ok = (body = sse(text('Hel'), text('lo'), { choices: [], usage: { prompt_tokens: 7, completion_tokens: 2, total_tokens: 12 } })) =>
  new Response(body);

function provider(answers: (Response | Error)[], over: Partial<ProviderOptions> = {}) {
  const waits: number[] = [];
  const bodies: any[] = [];
  const llm = createProvider({
    name: 'gemini', baseUrl: 'https://llm.test', key: 'secret-key', model: 'm', rpm: 6000,
    sleep: async (ms) => void waits.push(ms),
    fetch: (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(init.body as string));
      const next = answers.shift()!;
      if (next instanceof Error) throw next;
      return next;
    }) as unknown as typeof fetch,
    ...over,
  });
  return { llm, waits, bodies };
}
const ask = { messages: [{ role: 'user' as const, content: 'hi' }], tools: [] };

describe('provider', () => {
  it('joins streamed text and counts hidden thinking as output', async () => {
    const seen: string[] = [];
    const reply = await provider([ok()]).llm.complete({ ...ask, onText: (d) => seen.push(d) });
    expect(reply).toMatchObject({ message: { content: 'Hello' }, usage: { input: 7, output: 5 } });
    expect(seen).toEqual(['Hel', 'lo']);
  });
  it('joins tool calls, also when a provider reuses the index, and keeps the signature', async () => {
    const call = (index: number, id: string | undefined, name: string | undefined, args: string, extra?: object) =>
      ({ choices: [{ delta: { tool_calls: [{ index, id, function: { name, arguments: args }, ...extra }] } }] });
    const body = sse(call(0, 'a', 'one', '{"x"', { extra_content: { google: { thought_signature: 'S' } } }), call(0, undefined, undefined, ':1}'), call(0, 'b', 'two', '{}'));
    const { message } = await provider([ok(body)]).llm.complete(ask);
    expect(message.tool_calls).toEqual([
      { id: 'a', type: 'function', function: { name: 'one', arguments: '{"x":1}' }, extra_content: { google: { thought_signature: 'S' } } },
      { id: 'b', type: 'function', function: { name: 'two', arguments: '{}' } },
    ]);
    const next = { messages: [message], tools: [] };
    const gemini = provider([ok()]);
    await gemini.llm.complete(next);
    expect(gemini.bodies[0].messages[0].tool_calls[0].extra_content).toBeDefined();
    const groq = provider([ok()], { name: 'groq' });
    await groq.llm.complete(next);
    expect(groq.bodies[0].messages[0].tool_calls[0]).not.toHaveProperty('extra_content');
  });
  it('waits as long as the server says, then succeeds', async () => {
    const p = provider([new Response('slow down', { status: 429, headers: { 'retry-after': '7' } }), new Error('offline'), ok()]);
    expect((await p.llm.complete(ask)).message.content).toBe('Hello');
    expect(p.waits[0]).toBe(7000);
    expect(p.waits[1]).toBeGreaterThan(1000);
    expect(readRetryDelay(null, '{"retryDelay": "23s"}')).toBe(23_000);
    expect(readRetryDelay(null, 'Please retry in 4.5s.')).toBe(4500);
  });
  it('does not retry a bad key or a used-up day, and never shows the key', async () => {
    for (const res of [new Response('bad key', { status: 401 }), new Response('GenerateRequestsPerDay limit', { status: 429 })]) {
      const p = provider([res]);
      const err = await p.llm.complete(ask).catch((e: Error) => e);
      expect(String(err)).not.toContain('secret-key');
      expect(p.bodies).toHaveLength(1);
    }
  });
  it('spaces calls out to stay under the limit per minute', async () => {
    const p = provider(Array.from({ length: 6 }, () => ok()), { rpm: 60 });
    await Promise.all(Array.from({ length: 6 }, () => p.llm.complete(ask)));
    expect(p.waits.map((w) => Math.round(w / 1000))).toEqual([1, 2, 3].slice(0, p.waits.length));
    expect(p.waits.length).toBeGreaterThanOrEqual(2);
  });
  it('tries again when an answer stops in the middle, and throws the first part away', async () => {
    const cutText = `data: ${JSON.stringify(text('I found'))}\n\n`;
    const cutCall = `data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'a', function: { name: 'one', arguments: '{"x"' } }] } }] })}\n\n`;
    const tooLong = sse(text('I found'), { choices: [{ delta: {}, finish_reason: 'length' }] });
    for (const body of [cutText, cutCall, tooLong]) {
      const p = provider([ok(body), ok()]);
      let shown = '';
      const reply = await p.llm.complete({ ...ask, onText: (d) => (shown += d), onReset: () => (shown = '') });
      expect(reply.message.content).toBe('Hello');
      expect(shown).toBe('Hello');
      expect(p.bodies).toHaveLength(2);
    }
  });
  it('accepts a finished answer without an end marker, and reports why the model stopped', async () => {
    const p = provider([ok(`data: ${JSON.stringify(text('All done.'))}\n\n`)]);
    expect((await p.llm.complete(ask)).message.content).toBe('All done.');
    const q = provider([ok(sse(text('Hi.'), { choices: [{ delta: {}, finish_reason: 'stop' }] }))]);
    expect((await q.llm.complete(ask)).finish).toBe('stop');
  });
  it('uses the backup, and gives a clear error when nothing is left', async () => {
    const broken: Llm = { complete: () => Promise.reject(new Error('down')) };
    expect((await withFallback([broken, provider([ok()]).llm]).complete(ask)).message.content).toBe('Hello');
    await expect(withFallback([broken]).complete(ask)).rejects.toMatchObject({ code: 'LLM_BUSY', status: 503 });
  });
});
