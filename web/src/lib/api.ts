'use client';
import { useCallback, useEffect, useState } from 'react';
import type { ApiErrorBody, GenieEvent } from './types';

export class ApiError extends Error {
  constructor(readonly body: ApiErrorBody, readonly status: number) {
    super(body.message);
  }
}

async function toError(res: Response): Promise<ApiError> {
  const data = (await res.json().catch(() => null)) as { error?: ApiErrorBody } | null;
  if (res.status === 401 && window.location.pathname !== '/') {
    await fetch('/session', { method: 'DELETE' });
    window.location.assign('/');
  }
  return new ApiError(data?.error ?? { code: 'UNKNOWN', message: 'Something went wrong.', hint: 'Try again.' }, res.status);
}

export async function api<T>(path: string, options: { method?: string; body?: object } = {}): Promise<T> {
  const res = await fetch(path, {
    method: options.method ?? (options.body ? 'POST' : 'GET'),
    ...(options.body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(options.body) }),
  });
  if (!res.ok) throw await toError(res);
  return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
}

/** Loads something for a page, with its loading and error state. */
export function useLoad<T>(path: string | null) {
  const [state, setState] = useState<{ data?: T; error?: string; loading: boolean }>({ loading: true });
  const load = useCallback(async () => {
    if (!path) return;
    try {
      setState({ data: await api<T>(path), loading: false });
    } catch (err) {
      setState({ error: (err as Error).message, loading: false });
    }
  }, [path]);
  useEffect(() => {
    void load();
  }, [load]);
  return { ...state, reload: load, setData: (data: T) => setState({ data, loading: false }) };
}

/** Sends one chat message and reports each event as it arrives. */
export async function streamChat(body: object, onEvent: (e: GenieEvent) => void): Promise<void> {
  const res = await fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok || !res.body) throw await toError(res);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    buffer += value;
    const parts = buffer.split('\n\n');
    buffer = parts.pop()!;
    for (const part of parts) if (part.startsWith('data: ')) onEvent(JSON.parse(part.slice(6)) as GenieEvent);
  }
}
