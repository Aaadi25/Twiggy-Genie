import { cookies } from 'next/headers';
import { API_URL, COOKIE, offline } from '@/lib/server';

/** Logs in or signs up, and keeps the token in an httpOnly cookie. */
export async function POST(req: Request) {
  const { mode, ...body } = (await req.json()) as { mode?: string };
  try {
    const res = await fetch(`${API_URL}/api/auth/${mode === 'signup' ? 'signup' : 'login'}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store',
    });
    const data = await res.json();
    if (!res.ok) return Response.json(data, { status: res.status });
    (await cookies()).set(COOKIE, data.token, {
      httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production', path: '/', expires: new Date(data.expires_at),
    });
    return Response.json({ user: data.user });
  } catch {
    return offline();
  }
}

export async function DELETE() {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  jar.delete(COOKIE);
  if (token) {
    await fetch(`${API_URL}/api/auth/logout`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } }).catch(() => undefined);
  }
  return new Response(null, { status: 204 });
}
