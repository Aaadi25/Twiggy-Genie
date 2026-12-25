import 'server-only';

export const API_URL = (process.env.API_URL || 'http://localhost:4000').replace(/\/+$/, '');
export const COOKIE = 'twiggy_session';

export const offline = () =>
  Response.json({ error: { code: 'API_OFFLINE', message: 'The Twiggy API cannot be reached.', hint: 'Try again in a minute.' } },
    { status: 502 });
