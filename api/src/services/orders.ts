import { z } from 'zod';
import { HIGH_VALUE_LIMIT, type Ctx } from '../context.js';
import type { Queryable } from '../db/index.js';
import { sha256 } from '../lib/crypto.js';
import { AppError } from '../lib/errors.js';
import { travelMinutes } from '../lib/geo.js';
import { assertDishAllowed } from '../lib/rules.js';
import { sanitizeUntrusted } from '../lib/sanitize.js';
import { assertOpen, cartPrep, cartTotal, lockCart, publicCart, touchCart, type Cart } from './cart.js';
import { CANCELLABLE, schedule, STEPS, type OrderStatus } from './lifecycle.js';
import { getUser, type User } from './users.js';

export const PreviewInput = z.object({
  budget: z.number().positive().optional()
    .describe('Budget in rupees the user named for this order. Overrides the profile budget.'),
});
export const PlaceInput = z.object({
  confirmation_id: z.string().min(1).max(100).describe('The confirmation_id from preview_order.'),
  confirm_high_value: z.boolean().default(false)
    .describe(`Only for orders above Rs ${HIGH_VALUE_LIMIT}: true after the user said yes a second time.`),
});

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** Changes whenever anything the user agreed to changes: cart, prices, restaurant or address. */
const fingerprint = (cart: Cart, user: User) =>
  sha256(JSON.stringify([user.id, cart.version, cart.restaurant?.id, user.city, user.address,
    cart.lines.map((l) => [l.id, l.quantity, l.price])]));

/** Rules can change after a dish was added (profile edit, restaurant closes), so check them again. */
function assertCartOrderable(cart: Cart, user: User) {
  if (!cart.restaurant) throw new AppError('CART_EMPTY', 'The cart is empty.', 'Add a dish to the cart first.', 409);
  assertOpen(cart.restaurant);
  if (cart.restaurant.city !== user.city) {
    throw new AppError('OUT_OF_DELIVERY_AREA', 'The delivery address is in another city than the restaurant.',
      `Search for restaurants in ${user.city}.`, 422);
  }
  for (const line of cart.lines) assertDishAllowed(line, user);
  return cart.restaurant;
}

export async function previewOrder(ctx: Ctx, { id: userId }: User, input: z.output<typeof PreviewInput>) {
  return ctx.db.tx(async (q) => {
    const user = await getUser(q, userId);
    const cart = await lockCart(q, userId);
    assertCartOrderable(cart, user);
    const total = cartTotal(cart);
    const budget = input.budget ?? user.default_budget;
    const expiresAt = new Date(ctx.now().getTime() + ctx.confirmationTtlMinutes * 60_000);
    const [row] = await q.query<{ id: string }>(
      `INSERT INTO order_confirmations(user_id, fingerprint, total, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`, [userId, fingerprint(cart, user), total, ctx.now(), expiresAt]);
    const over = budget !== null && total > budget;
    const high = total > HIGH_VALUE_LIMIT;
    return {
      confirmation_id: row!.id,
      expires_at: expiresAt.toISOString(),
      cart: { ...publicCart(cart, user), budget, over_budget: over },
      delivery_address: `${user.address}, ${user.city}`,
      over_budget_by: over ? total - budget : 0,
      needs_extra_confirmation: high,
      warnings: [
        ...(over ? [`The total of Rs ${total} is Rs ${total - budget} over the budget of Rs ${budget}.`] : []),
        ...(high ? [`The total is above Rs ${HIGH_VALUE_LIMIT}, so the user must confirm twice.`] : []),
      ],
      next_step: 'Show this preview to the user and wait for a clear yes before calling place_order.',
    };
  });
}

interface OrderRow {
  id: string; user_id: string; restaurant_id: string; status: OrderStatus; total: number; delivery_address: string;
  prep_minutes: number; travel_minutes: number; sim_speed: number; placed_at: Date;
}

export async function placeOrder(ctx: Ctx, { id: userId }: User, input: z.output<typeof PlaceInput>) {
  const result = await ctx.db.tx(async (q): Promise<AppError | string> => {
    // The row lock makes a second call with the same id wait here, then see used_at.
    const [conf] = UUID.test(input.confirmation_id)
      ? await q.query<{ fingerprint: string; expires_at: Date; used_at: Date | null; order_id: string | null;
          high_value_asked_at: Date | null }>(
        'SELECT * FROM order_confirmations WHERE id = $1 AND user_id = $2 FOR UPDATE', [input.confirmation_id, userId])
      : [];
    if (!conf) {
      throw new AppError('CONFIRMATION_INVALID', 'This confirmation id does not exist for this user.',
        'Call preview_order, show the preview, and use the new confirmation_id after the user says yes.', 409);
    }
    if (conf.used_at) {
      throw new AppError('CONFIRMATION_ALREADY_USED', 'This confirmation id was already used. No second order was made.',
        'The order exists: use track_order with the order_id in details. To order again, call preview_order again.', 409,
        { order_id: conf.order_id });
    }
    const now = ctx.now();
    if (conf.expires_at <= now) {
      throw new AppError('CONFIRMATION_EXPIRED', 'This confirmation id has expired.',
        'Call preview_order again and ask the user to confirm the new preview.', 409);
    }
    const cart = await lockCart(q, userId);
    const user = await getUser(q, userId);
    if (fingerprint(cart, user) !== conf.fingerprint) {
      throw new AppError('CART_CHANGED', 'The cart, prices or address changed after the preview.',
        'Call preview_order again and ask the user to confirm the new preview.', 409);
    }
    const restaurant = assertCartOrderable(cart, user);
    const total = cartTotal(cart);

    // The first attempt is always refused, even with confirm_high_value: true, so an agent cannot
    // skip the second question. Returned, not thrown, so that high_value_asked_at is committed.
    if (total > HIGH_VALUE_LIMIT && !(input.confirm_high_value && conf.high_value_asked_at)) {
      await q.query('UPDATE order_confirmations SET high_value_asked_at = COALESCE(high_value_asked_at, $2) WHERE id = $1',
        [input.confirmation_id, now]);
      return new AppError('HIGH_VALUE_CONFIRMATION_REQUIRED',
        `The total is Rs ${total}, above Rs ${HIGH_VALUE_LIMIT}. The order was not placed.`,
        `Ask the user again if they really want to spend Rs ${total}. After a clear yes, call place_order with the same confirmation_id and confirm_high_value: true.`,
        409, { total, limit: HIGH_VALUE_LIMIT });
    }

    const [order] = await q.query<{ id: string }>(
      `INSERT INTO orders(user_id, restaurant_id, total, delivery_address, prep_minutes, travel_minutes, sim_speed, placed_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id`,
      [userId, restaurant.id, total, `${user.address}, ${user.city}`, cartPrep(cart), travelMinutes(restaurant, user),
        ctx.simSpeed, now]);
    const orderId = order!.id;
    await q.query(
      `INSERT INTO order_items(order_id, dish_id, name, unit_price, quantity)
       SELECT $1, i.dish_id, d.name, d.price, i.quantity FROM cart_items i JOIN dishes d ON d.id = i.dish_id
       WHERE i.user_id = $2`, [orderId, userId]);
    await q.query(`INSERT INTO order_events(order_id, status, at) VALUES ($1, 'PLACED', $2)`, [orderId, now]);
    await q.query('UPDATE order_confirmations SET used_at = $2, order_id = $3 WHERE id = $1',
      [input.confirmation_id, now, orderId]);
    await q.query('DELETE FROM cart_items WHERE user_id = $1', [userId]);
    await touchCart(q, userId);
    return orderId;
  });
  if (result instanceof AppError) throw result;
  return trackOrder(ctx, userId, result);
}

/** Loads one of this user's orders and moves it to the step it should be at by now. */
async function loadCurrent(ctx: Ctx, q: Queryable, userId: string, orderId: string): Promise<OrderRow> {
  const [order] = UUID.test(orderId)
    ? await q.query<OrderRow>('SELECT * FROM orders WHERE id = $1 AND user_id = $2 FOR UPDATE', [orderId, userId])
    : [];
  if (!order) {
    throw new AppError('ORDER_NOT_FOUND', 'This user has no order with that id.', 'Check the order_id from place_order.', 404);
  }
  if (order.status === 'CANCELLED' || order.status === 'DELIVERED') return order;
  const due = schedule(order).filter((s) => s.at <= ctx.now() && STEPS.indexOf(s.status) > STEPS.indexOf(order.status as never));
  for (const step of due) {
    await q.query('INSERT INTO order_events(order_id, status, at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
      [order.id, step.status, step.at]);
    order.status = step.status;
  }
  if (due.length) await q.query('UPDATE orders SET status = $2 WHERE id = $1', [order.id, order.status]);
  return order;
}

async function publicOrder(q: Queryable, o: OrderRow, now: Date) {
  const [restaurant] = await q.query<{ name: string }>('SELECT name FROM restaurants WHERE id = $1', [o.restaurant_id]);
  const items = await q.query<{ dish_id: string; name: string; unit_price: number; quantity: number }>(
    'SELECT dish_id, name, unit_price, quantity FROM order_items WHERE order_id = $1 ORDER BY dish_id', [o.id]);
  const events = await q.query<{ status: OrderStatus; at: Date }>(
    'SELECT status, at FROM order_events WHERE order_id = $1 ORDER BY at', [o.id]);
  const plan = schedule(o);
  const finished = o.status === 'DELIVERED' || o.status === 'CANCELLED';
  const left = (plan.at(-1)!.at.getTime() - now.getTime()) / 60_000;
  return {
    order_id: o.id,
    status: o.status,
    restaurant: { id: o.restaurant_id, name: sanitizeUntrusted(restaurant!.name, 80).text },
    items: items.map((i) => ({ ...i, name: sanitizeUntrusted(i.name, 80).text })),
    total: o.total,
    delivery_address: o.delivery_address,
    placed_at: o.placed_at.toISOString(),
    eta_minutes: o.prep_minutes + o.travel_minutes,
    /** In simulated minutes, the same unit as eta_minutes. */
    minutes_left: finished ? 0 : Math.max(0, Math.ceil(left * o.sim_speed)),
    can_cancel: CANCELLABLE.includes(o.status),
    timeline: events.map((e) => ({ status: e.status, at: e.at.toISOString() })),
    next: finished ? null : plan.filter((s) => s.at > now).map((s) => ({ status: s.status, at: s.at.toISOString() }))[0] ?? null,
  };
}
export type PublicOrder = Awaited<ReturnType<typeof publicOrder>>;

export const trackOrder = (ctx: Ctx, userId: string, orderId: string) =>
  ctx.db.tx(async (q) => publicOrder(q, await loadCurrent(ctx, q, userId, orderId), ctx.now()));

export async function trackLatestOrder(ctx: Ctx, userId: string) {
  const [latest] = await listOrders(ctx, userId, 1);
  if (!latest) throw new AppError('ORDER_NOT_FOUND', 'This user has no orders yet.', 'Place an order first.', 404);
  return latest;
}

export async function listOrders(ctx: Ctx, userId: string, limit = 10) {
  const ids = await ctx.db.query<{ id: string }>(
    'SELECT id FROM orders WHERE user_id = $1 ORDER BY placed_at DESC LIMIT $2', [userId, limit]);
  const orders: PublicOrder[] = [];
  for (const { id } of ids) orders.push(await trackOrder(ctx, userId, id));
  return orders;
}

export const cancelOrder = (ctx: Ctx, userId: string, orderId: string) =>
  ctx.db.tx(async (q) => {
    const order = await loadCurrent(ctx, q, userId, orderId);
    if (!CANCELLABLE.includes(order.status)) {
      throw new AppError('CANNOT_CANCEL', `The order is ${order.status}, so it can no longer be cancelled.`,
        'Orders can be cancelled until they are out for delivery.', 409, { status: order.status });
    }
    await q.query(`UPDATE orders SET status = 'CANCELLED' WHERE id = $1`, [order.id]);
    await q.query(`INSERT INTO order_events(order_id, status, at) VALUES ($1, 'CANCELLED', $2)`, [order.id, ctx.now()]);
    return publicOrder(q, { ...order, status: 'CANCELLED' }, ctx.now());
  });
