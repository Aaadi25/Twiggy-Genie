import { config } from '../config.js';
import { AppError } from '../lib/errors.js';
import { looksCut } from './policy.js';

export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
  /** Gemini puts a signature here and wants it back unchanged. */
  extra_content?: unknown;
}
export interface Message {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}
export interface LlmTool {
  type: 'function';
  function: { name: string; description: string; parameters: object };
}
export interface LlmRequest {
  messages: Message[];
  tools: LlmTool[];
  onText?: (delta: string) => void;
  /** The text so far must be thrown away, because the answer is being tried again. */
  onReset?: () => void;
}
export interface LlmReply {
  message: Message;
  usage: { input: number; output: number };
  model: string;
  /** Why the model stopped, in its provider's words. Missing if the stream did not say. */
  finish?: string;
}
/** The agent only knows this interface. Tests use a scripted fake. */
export interface Llm {
  complete(request: LlmRequest): Promise<LlmReply>;
}

export interface ProviderOptions {
  name: 'gemini' | 'groq';
  baseUrl: string;
  key: string;
  model: string;
  rpm: number;
  /** Longest single wait before giving up on this provider. */
  maxWaitMs?: number;
  attempts?: number;
  sleep?: (ms: number) => Promise<void>;
  fetch?: typeof fetch;
}

class ProviderError extends Error {
  constructor(message: string, readonly retryable: boolean, readonly waitMs?: number) {
    super(message);
  }
}

/** Free tiers say how long to wait in a header (Groq) or in the error text (Gemini). */
export function readRetryDelay(header: string | null, body: string): number | undefined {
  const seconds = Number(header);
  if (header && Number.isFinite(seconds)) return seconds * 1000;
  const match = /"retryDelay"\s*:\s*"([\d.]+)s"|retry in ([\d.]+)\s*s/i.exec(body);
  return match ? Number(match[1] ?? match[2]) * 1000 : undefined;
}

/** Gemini and Groq both offer the OpenAI chat format, so one client covers both. */
export function createProvider(options: ProviderOptions): Llm {
  const { name, baseUrl, key, model, rpm, maxWaitMs = 40_000, attempts = 4 } = options;
  const sleep = options.sleep ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const doFetch = options.fetch ?? fetch;

  // Throttle: calls get start times 60/rpm seconds apart, after a small burst.
  const gap = 60_000 / rpm;
  const burst = 3;
  let nextSlot = 0;
  async function waitForSlot() {
    const now = Date.now();
    nextSlot = Math.max(nextSlot, now - burst * gap) + gap;
    const wait = nextSlot - now;
    if (wait > maxWaitMs) {
      nextSlot -= gap;
      throw new ProviderError(`${name} queue is full`, false);
    }
    if (wait > 0) await sleep(wait);
  }

  async function once(req: LlmRequest): Promise<LlmReply> {
    const messages = name === 'gemini' ? req.messages
      : req.messages.map((m) => m.tool_calls
        ? { ...m, tool_calls: m.tool_calls.map(({ extra_content: _, ...call }) => call) } : m);
    let res: Response;
    try {
      res = await doFetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model, messages, stream: true, stream_options: { include_usage: true }, reasoning_effort: 'low',
          ...(req.tools.length && { tools: req.tools, tool_choice: 'auto' }),
        }),
        signal: AbortSignal.timeout(60_000),
      });
    } catch (err) {
      throw new ProviderError(`${name} cannot be reached: ${(err as Error).name}`, true);
    }
    if (!res.ok || !res.body) {
      const body = (await res.text()).slice(0, 2000);
      // A used-up daily quota does not come back in seconds, so waiting is pointless.
      const daily = res.status === 429 && /per ?day|\bRPD\b|\bTPD\b/i.test(body);
      const badToolCall = res.status === 400 && /tool_use_failed|failed to call a function/i.test(body);
      throw new ProviderError(`${name} answered ${res.status}: ${body.replace(/\s+/g, ' ').slice(0, 300)}`,
        !daily && (res.status === 429 || res.status >= 500 || badToolCall),
        readRetryDelay(res.headers.get('retry-after'), body));
    }
    return readStream(res.body, model, req.onText);
  }

  return {
    async complete(req) {
      for (let attempt = 1; ; attempt++) {
        let wroteText = false;
        try {
          await waitForSlot();
          return await once({ ...req, onText: (d) => ((wroteText = true), req.onText?.(d)) });
        } catch (err) {
          const e = err instanceof ProviderError ? err : new ProviderError(`${name} stream broke: ${(err as Error).message}`, true);
          if (wroteText) req.onReset?.();
          const wait = e.waitMs ?? 1000 * 2 ** (attempt - 1) * (0.75 + Math.random() / 2);
          console.warn(`LLM attempt ${attempt} failed: ${e.message}`);
          if (!e.retryable || attempt >= attempts || wait > maxWaitMs) throw e;
          await sleep(wait);
        }
      }
    },
  };
}

interface Chunk {
  choices?: { finish_reason?: string | null; delta?: { content?: string | null; tool_calls?: (Partial<ToolCall> & { index?: number })[] } }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number } | null;
  error?: { message?: string };
}

const isJson = (text: string) => {
  try {
    JSON.parse(text || '{}');
    return true;
  } catch {
    return false;
  }
};

/** Joins a stream of small pieces into one message. */
export async function readStream(body: ReadableStream<Uint8Array>, model: string, onText?: (d: string) => void): Promise<LlmReply> {
  const calls: ToolCall[] = [];
  let slots: Record<number, ToolCall> = {};
  let content = '';
  let usage = { input: 0, output: 0 };
  let finish: string | undefined;
  let sawEnd = false;

  const handle = (line: string) => {
    if (!line.startsWith('data:')) return;
    const data = line.slice(5).trim();
    if (data === '[DONE]') sawEnd = true;
    if (!data || data === '[DONE]') return;
    const chunk = JSON.parse(data) as Chunk;
    if (chunk.error) throw new Error(chunk.error.message ?? 'unknown error');
    if (chunk.usage) {
      const input = chunk.usage.prompt_tokens ?? 0;
      // Hidden thinking is billed as output. Gemini counts it only in the total.
      usage = { input, output: Math.max(chunk.usage.completion_tokens ?? 0, (chunk.usage.total_tokens ?? 0) - input) };
    }
    finish = chunk.choices?.[0]?.finish_reason ?? finish;
    const delta = chunk.choices?.[0]?.delta;
    if (delta?.content) {
      content += delta.content;
      onText?.(delta.content);
    }
    for (const part of delta?.tool_calls ?? []) {
      const index = part.index ?? calls.length;
      let call = slots[index];
      // Some providers send several calls with the same index; a new id means a new call.
      if (!call || (part.id && call.id && part.id !== call.id)) {
        call = { id: part.id || `call_${calls.length + 1}_${Date.now()}`, type: 'function', function: { name: '', arguments: '' } };
        slots = { ...slots, [index]: call };
        calls.push(call);
      }
      call.function.name ||= part.function?.name ?? '';
      call.function.arguments += part.function?.arguments ?? '';
      if (part.extra_content) call.extra_content = part.extra_content;
    }
  };

  let buffer = '';
  const decoder = new TextDecoder();
  for await (const bytes of body) {
    buffer += decoder.decode(bytes, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop()!;
    lines.forEach(handle);
  }
  handle(buffer);
  if (!content && !calls.length) throw new Error('empty answer');
  if (finish === 'length' || finish === 'content_filter') throw new Error(`answer stopped by ${finish}`);
  // Not every provider sends an end marker every time, so its absence counts only if the answer is also unfinished.
  const unfinished = calls.length ? calls.some((c) => !isJson(c.function.arguments)) : looksCut(content);
  if (!finish && !sawEnd && unfinished) throw new Error('the stream ended early');
  return { message: { role: 'assistant', content: content || null, ...(calls.length && { tool_calls: calls }) }, usage, model, finish };
}

const lastResort = () => new AppError('LLM_BUSY', 'Genie\'s language model is busy or over its free limit right now.',
  'Wait a minute and send the message again. Your cart is safe.', 503);

/** Tries the first provider, then the backup. */
export function withFallback(providers: Llm[]): Llm {
  return {
    async complete(req) {
      for (const [i, provider] of providers.entries()) {
        try {
          return await provider.complete(req);
        } catch (err) {
          if (i < providers.length - 1) console.warn('Switching to the backup language model.');
          else console.error('All language models failed:', (err as Error).message);
        }
      }
      throw lastResort();
    },
  };
}

const BASE_URLS = {
  gemini: 'https://generativelanguage.googleapis.com/v1beta/openai',
  groq: 'https://api.groq.com/openai/v1',
};

export function createLlmFromConfig(): Llm {
  const order = config.llm.first === 'gemini' ? (['gemini', 'groq'] as const) : (['groq', 'gemini'] as const);
  const providers = order.flatMap((name) => {
    const { key, model, rpm } = config.llm[name];
    return key ? [createProvider({ name, baseUrl: BASE_URLS[name], key, model, rpm })] : [];
  });
  if (providers.length) return withFallback(providers);
  return {
    complete: () => Promise.reject(new AppError('LLM_NOT_CONFIGURED', 'Genie has no language model key yet.',
      'Set GEMINI_API_KEY or GROQ_API_KEY in api/.env (or in the Render dashboard) and restart.', 503)),
  };
}
