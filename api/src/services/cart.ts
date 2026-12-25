import { z } from 'zod';
import type { Ctx } from '../context.js';
import { HIGH_VALUE_LIMIT } from '../context.js';
import type { Queryable } from '../db/index.js';
import { AppError } from '../lib/errors.js';
import { travelMinutes } from '../lib/geo.js';
import { ALLERGENS, assertDishAllowed, DIETS } from '../lib/rules.js';
import { sanitizeUntrusted } from '../lib/sanitize.js';
import { findRestaurant, type Dish, type Restaurant } from './catalog.js';
import type { User } from './users.js';

export const MAX_QUANTITY = 50;

export const CartItemInput = z.object({
  dish_id: z.string().min(1).max(20).describe('Dish id like D0001 from a menu or search.'),
  quantity: z.number().int().min(0).max(MAX_QUANTITY).default(1).describe('How many. With mode "set", 0 removes the dish.'),
  mode: z.enum(['add', 'set']).default('add')
    .describe('"add" adds to the quantity already in the cart. "set" makes it exactly this quantity.'),
  replace_cart: z.boolean().default(false)
    .describe('Empty the cart first. Needed to switch to another restaurant. Only use it if the user agreed.'),
  avoid_allergens: z.array(z.enum(ALLERGENS)).default([])
    .describe('Allergens the user named in this conversation. The profile allergens are always checked too.'),
  also_diet: z.enum(DIETS).optional()
    .describe('A stricter diet the user named in this conversation. The profile diet is always checked too.'),
});

export interface CartLine extends Dish { quantity: number }
export interface Cart { version: number; restaurant: Restaurant | null; lines: CartLine[] }

/** Locks this user's cart row, so two requests at once cannot mix their changes. */
export async function lockCart(q: Queryable, userId: string): Promise<Cart> {
  await q.query('INSERT INTO carts(user_id) VALUES ($1) ON CONFLICT DO NOTHING', [userId]);
  await q.query('SELECT 1 FROM carts WHERE user_id = $1 FOR UPDATE', [userId]);
  return readCart(q, userId);
}

export async function readCart(q: Queryable, userId: string): Promise<Cart> {
  const [cart] = await q.query<{ version: number; restaurant_id: string | null }>(
    'SELECT version, restaurant_id FROM carts WHERE user_id = $1', [userId]);
  const lines = await q.query<CartLine>(
    `SELECT d.*, i.quantity FROM cart_items i JOIN dishes d ON d.id = i.dish_id
     WHERE i.user_id = $1 ORDER BY i.added_at, d.id`, [userId]);
  const restaurant = lines.length && cart?.restaurant_id ? await findRestaurant(q, cart.restaurant_id) : null;
  return { version: cart?.version ?? 0, restaurant, lines };
}

export const cartTotal = (cart: Cart) => cart.lines.reduce((sum, l) => sum + l.price * l.quantity, 0);
/** Dishes are cooked in parallel, so the slowest one decides. */
export const cartPrep = (cart: Cart) => Math.max(0, ...cart.lines.map((l) => l.prep_minutes));

export function publicCart(cart: Cart, user: User) {
  const total = cartTotal(cart);
  const travel = cart.restaurant ? travelMinutes(cart.restaurant, user) : 0;
  return {
    restaurant: cart.restaurant && {
      id: cart.restaurant.id, name: sanitizeUntrusted(cart.restaurant.name, 80).text, is_open: cart.restaurant.is_open,
    },
    items: cart.lines.map((l) => ({
      dish_id: l.id, name: sanitizeUntrusted(l.name, 80).text, quantity: l.quantity, unit_price: l.price,
      line_total: l.price * l.quantity, veg_type: l.veg_type, jain_friendly: l.jain_friendly,
      spice_level: l.spice_level, allergens: l.allergens,
    })),
    item_count: cart.lines.reduce((n, l) => n + l.quantity, 0),
    total,
    eta_minutes: cart.lines.length ? cartPrep(cart) + travel : null,
    budget: user.default_budget,
    over_budget: user.default_budget !== null && total > user.default_budget,
    needs_extra_confirmation: total > HIGH_VALUE_LIMIT,
  };
}

export const viewCart = async (ctx: Ctx, user: User) => publicCart(await readCart(ctx.db, user.id), user);

export function assertOpen(r: Restaurant): void {
  if (!r.is_open) {
    throw new AppError('RESTAURANT_CLOSED', `${sanitizeUntrusted(r.name, 80).text} is closed and cannot take orders.`,
      'Search again and offer an open restaurant.', 409, { restaurant_id: r.id });
  }
}

export async function changeCartItem(ctx: Ctx, user: User, input: z.output<typeof CartItemInput>) {
  return ctx.db.tx(async (q) => {
    const dishId = input.dish_id.trim().toUpperCase();
    const [dish] = await q.query<Dish>('SELECT * FROM dishes WHERE id = $1', [dishId]);
    if (!dish) {
      throw new AppError('DISH_NOT_FOUND', `There is no dish with id ${dishId}.`,
        'Use a dish id like D0001 from a menu or a restaurant search.', 404);
    }
    const cart = await lockCart(q, user.id);
    const lines = input.replace_cart ? [] : cart.lines;
    const before = lines.find((l) => l.id === dish.id)?.quantity ?? 0;
    const quantity = input.mode === 'set' ? input.quantity : before + input.quantity;

    if (input.mode === 'add' && input.quantity === 0) {
      throw new AppError('INVALID_QUANTITY', 'Cannot add zero items.', 'Use quantity 1 or more, or mode "set" with 0 to remove.');
    }
    if (quantity > MAX_QUANTITY) {
      throw new AppError('INVALID_QUANTITY', `At most ${MAX_QUANTITY} of one dish can be ordered.`, 'Use a smaller quantity.');
    }
    if (quantity > 0) {
      assertDishAllowed(dish, { diet: user.diet, allergens: [...user.allergens, ...input.avoid_allergens] });
      if (input.also_diet) assertDishAllowed(dish, { diet: input.also_diet, allergens: [] });
      const restaurant = await findRestaurant(q, dish.restaurant_id);
      assertOpen(restaurant);
      if (restaurant.city !== user.city) {
        throw new AppError('OUT_OF_DELIVERY_AREA', `This restaurant is in ${restaurant.city}, the user is in ${user.city}.`,
          `Search for restaurants in ${user.city}.`, 422);
      }
      const other = lines.find((l) => l.restaurant_id !== dish.restaurant_id);
      if (other) {
        throw new AppError('CART_HAS_OTHER_RESTAURANT', 'The cart already has dishes from another restaurant.',
          'Ask the user if they want to start a new cart. If yes, call again with replace_cart: true.', 409,
          { cart_restaurant_id: other.restaurant_id, dish_restaurant_id: dish.restaurant_id });
      }
    } else if (before === 0 && !input.replace_cart) {
      throw new AppError('NOT_IN_CART', `${dish.name} is not in the cart.`, 'View the cart to see what can be removed.', 404);
    }

    if (input.replace_cart) await q.query('DELETE FROM cart_items WHERE user_id = $1', [user.id]);
    if (quantity === 0) await q.query('DELETE FROM cart_items WHERE user_id = $1 AND dish_id = $2', [user.id, dish.id]);
    else {
      await q.query(
        `INSERT INTO cart_items(user_id, dish_id, quantity) VALUES ($1, $2, $3)
         ON CONFLICT (user_id, dish_id) DO UPDATE SET quantity = excluded.quantity`, [user.id, dish.id, quantity]);
    }
    await touchCart(q, user.id, quantity > 0 ? dish.restaurant_id : undefined);
    return publicCart(await readCart(q, user.id), user);
  });
}

/** Every change makes older confirmation ids useless. */
export const touchCart = (q: Queryable, userId: string, restaurantId?: string) =>
  q.query(`UPDATE carts SET version = version + 1, restaurant_id = COALESCE($2, restaurant_id), updated_at = now()
           WHERE user_id = $1`, [userId, restaurantId ?? null]);

export async function clearCart(ctx: Ctx, user: User) {
  return ctx.db.tx(async (q) => {
    await lockCart(q, user.id);
    await q.query('DELETE FROM cart_items WHERE user_id = $1', [user.id]);
    await touchCart(q, user.id);
    return publicCart(await readCart(q, user.id), user);
  });
}
