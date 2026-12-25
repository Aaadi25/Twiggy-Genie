import { cookies } from 'next/headers';
import { API_URL, COOKIE, offline } from '@/lib/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Passes browser calls on to the API and adds the token from an httpOnly cookie. Page scripts never
 * see the token, so injected script cannot steal it. Answers are streamed through.
 */
async function forward(req: Request, { params }: { params: Promise<{ path: string[] }> }) {
  const { path } = await params;
  const token = (await cookies()).get(COOKIE)?.value;
  const hasBody = req.method !== 'GET' && req.method !== 'DELETE';
  try {
    const res = await fetch(`${API_URL}/api/${path.map(encodeURIComponent).join('/')}${new URL(req.url).search}`, {
      method: req.method,
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
      body: hasBody ? await req.text() : undefined,
      cache: 'no-store',
      signal: req.signal,
    });
    return new Response(res.body, {
      status: res.status,
      headers: { 'Content-Type': res.headers.get('content-type') ?? 'application/json', 'Cache-Control': 'no-cache, no-transform' },
    });
  } catch {
    return offline();
  }
}

export { forward as GET, forward as POST, forward as PATCH, forward as DELETE };
