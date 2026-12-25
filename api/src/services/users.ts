import { z } from 'zod';
import type { Ctx } from '../context.js';
import type { Queryable } from '../db/index.js';
import { hashPassword, newToken, sha256, verifyPassword } from '../lib/crypto.js';
import { AppError } from '../lib/errors.js';
import { CITY_NAMES, parseCity, resolveLocation } from '../lib/geo.js';
import { ALLERGENS, DIETS, parseAllergen, parseDiet, type Allergen, type Diet } from '../lib/rules.js';

export interface User {
  id: string;
  kind: 'registered' | 'eval';
  email: string | null;
  name: string;
  diet: Diet;
  allergens: Allergen[];
  default_budget: number | null;
  city: string;
  address: string;
  lat: number;
  lng: number;
}

const USER_COLUMNS = 'id, kind, email, name, diet, allergens, default_budget, city, address, lat, lng';

/** Turns a parser that returns undefined for unknown input into a zod type with a clear message. */
const parsed = <T>(parse: (raw: string) => T | undefined, what: string, allowed: readonly string[]) =>
  z.string().max(60).transform((raw, ctx) => {
    const value = parse(raw);
    if (value !== undefined) return value;
    ctx.addIssue({ code: 'custom', message: `Unknown ${what}. Use one of: ${allowed.join(', ')}` });
    return z.NEVER;
  });

const diet = parsed(parseDiet, 'diet', DIETS);
const city = parsed(parseCity, 'city', CITY_NAMES);
const allergens = z.array(parsed(parseAllergen, 'allergen', ALLERGENS)).max(20)
  .transform((lists) => [...new Set(lists.flat())]);
const budget = z.number().int().positive().max(100_000).nullable();
const address = z.string().trim().min(5).max(200);
const name = z.string().trim().min(1).max(60);
const email = z.string().trim().toLowerCase().pipe(z.email().max(200));

export const SignupInput = z.object({
  email, name, city, address, diet,
  password: z.string().min(8).max(128),
  allergens: allergens.default([]),
  default_budget: budget.default(null),
});
export const LoginInput = z.object({ email, password: z.string().min(1).max(128) });
export const ProfileInput = z.object({ name, city, address, diet, allergens, default_budget: budget }).partial();
export const EvalTokenInput = z.object({
  diet, city,
  allergens: allergens.nullish().transform((a) => a ?? []),
  budget: z.number().positive().max(100_000).transform((n) => Math.max(1, Math.floor(n))).nullish(),
});

const HOUR = 3_600_000;
const TOKEN_LIFETIME = { session: 7 * 24 * HOUR, mcp: 60 * 24 * HOUR, eval: 7 * 24 * HOUR };

export async function issueToken(ctx: Ctx, userId: string, kind: keyof typeof TOKEN_LIFETIME, q: Queryable = ctx.db) {
  const token = newToken();
  const expiresAt = new Date(ctx.now().getTime() + TOKEN_LIFETIME[kind]);
  await q.query('INSERT INTO access_tokens(user_id, token_hash, kind, expires_at) VALUES ($1, $2, $3, $4)',
    [userId, sha256(token), kind, expiresAt]);
  return { token, expires_at: expiresAt.toISOString() };
}

export async function signup(ctx: Ctx, input: z.output<typeof SignupInput>) {
  const hash = await hashPassword(input.password);
  const at = resolveLocation(input.city, input.address);
  const [user] = await ctx.db.query<User>(
    `INSERT INTO users(email, password_hash, name, diet, allergens, default_budget, city, address, lat, lng)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (email) DO NOTHING RETURNING ${USER_COLUMNS}`,
    [input.email, hash, input.name, input.diet, input.allergens, input.default_budget, input.city, input.address,
      at.lat, at.lng]);
  if (!user) throw new AppError('EMAIL_TAKEN', 'An account with this email already exists.', 'Log in instead.', 409);
  return { user, ...(await issueToken(ctx, user.id, 'session')) };
}

let decoyHash: Promise<string> | undefined;

export async function login(ctx: Ctx, input: z.output<typeof LoginInput>) {
  const [row] = await ctx.db.query<User & { password_hash: string }>(
    `SELECT ${USER_COLUMNS}, password_hash FROM users WHERE email = $1 AND kind = 'registered'`, [input.email]);
  // Hash something even when the email is unknown, so response time does not reveal who has an account.
  const ok = await verifyPassword(input.password, row?.password_hash ?? (await (decoyHash ??= hashPassword('decoy'))));
  if (!row || !ok) throw new AppError('BAD_LOGIN', 'Email or password is wrong.', 'Check both and try again.', 401);
  const { password_hash: _, ...user } = row;
  return { user, ...(await issueToken(ctx, user.id, 'session')) };
}

export async function createEvalUser(ctx: Ctx, input: z.output<typeof EvalTokenInput>) {
  const at = resolveLocation(input.city, '');
  return ctx.db.tx(async (q) => {
    const [user] = await q.query<{ id: string }>(
      `INSERT INTO users(kind, name, diet, allergens, default_budget, city, address, lat, lng)
       VALUES ('eval', 'Eval user', $1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [input.diet, input.allergens, input.budget ?? null, input.city, 'City centre', at.lat, at.lng]);
    return issueToken(ctx, user!.id, 'eval', q);
  });
}

export async function authenticate(ctx: Ctx, header: string | undefined): Promise<User> {
  const token = /^Bearer\s+(\S+)$/i.exec(header ?? '')?.[1];
  const [user] = token
    ? await ctx.db.query<User>(
      `SELECT ${USER_COLUMNS.split(', ').map((c) => `u.${c}`).join(', ')}
       FROM access_tokens t JOIN users u ON u.id = t.user_id WHERE t.token_hash = $1 AND t.expires_at > $2`,
      [sha256(token), ctx.now()])
    : [];
  if (!user) {
    throw new AppError('UNAUTHORIZED', 'The access token is missing, wrong or expired.',
      'Send "Authorization: Bearer <token>". Log in again, or get a test token from POST /api/eval/token.', 401);
  }
  return user;
}

export const logout = (ctx: Ctx, header: string) =>
  ctx.db.query('DELETE FROM access_tokens WHERE token_hash = $1', [sha256(header.replace(/^Bearer\s+/i, ''))]);

export async function getUser(q: Queryable, id: string): Promise<User> {
  const [user] = await q.query<User>(`SELECT ${USER_COLUMNS} FROM users WHERE id = $1`, [id]);
  if (!user) throw new AppError('UNAUTHORIZED', 'This account no longer exists.', 'Sign up again.', 401);
  return user;
}

export async function updateProfile(ctx: Ctx, user: User, patch: z.output<typeof ProfileInput>): Promise<User> {
  if (patch.city && patch.city !== user.city && !patch.address) {
    throw new AppError('ADDRESS_REQUIRED', 'A new city needs a new address.', 'Send address together with city.');
  }
  const next = { ...user, ...patch };
  const at = patch.city || patch.address ? resolveLocation(next.city, next.address) : user;
  const [saved] = await ctx.db.query<User>(
    `UPDATE users SET name=$2, diet=$3, allergens=$4, default_budget=$5, city=$6, address=$7, lat=$8, lng=$9
     WHERE id=$1 RETURNING ${USER_COLUMNS}`,
    [user.id, next.name, next.diet, next.allergens, next.default_budget, next.city, next.address, at.lat, at.lng]);
  return saved!;
}
