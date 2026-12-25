import type { Response } from 'express';

/** Server-sent events: one long answer that carries many small JSON messages. */
export function openStream(res: Response) {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  const beat = setInterval(() => res.write(': still here\n\n'), 15_000); // keeps proxies from closing a quiet stream
  res.on('close', () => clearInterval(beat));
  return {
    get open() { return !res.destroyed && !res.writableEnded; },
    send(data: object) { if (this.open) res.write(`data: ${JSON.stringify(data)}\n\n`); },
    end() { clearInterval(beat); res.end(); },
  };
}
