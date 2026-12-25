import type { Ctx } from '../context.js';
import { allergenHits, fitsDiet } from '../lib/rules.js';
import { sanitizeUntrusted } from '../lib/sanitize.js';
import type { Dish } from './catalog.js';
import type { User } from './users.js';

export interface Usual {
  restaurant: { id: string; name: string };
  items: { dish_id: string; name: string; quantity: number }[];
  /** How many past orders this is based on. */
  times: number;
}

/**
 * What the user keeps ordering, read from past orders. Cancelled orders, closed restaurants, other
 * cities and dishes that no longer fit the profile do not count.
 */
export async function getUsual(ctx: Ctx, user: User): Promise<Usual | null> {
  const rows = await ctx.db.query<Dish & { order_id: string; quantity: number; restaurant: string }>(
    `SELECT d.*, i.order_id, i.quantity, r.name AS restaurant
     FROM (SELECT id, placed_at FROM orders WHERE user_id = $1 AND status <> 'CANCELLED' ORDER BY placed_at DESC LIMIT 30) o
     JOIN order_items i ON i.order_id = o.id JOIN dishes d ON d.id = i.dish_id JOIN restaurants r ON r.id = d.restaurant_id
     WHERE r.is_open AND r.city = $2 ORDER BY o.placed_at DESC, d.id`, [user.id, user.city]);
  const ok = rows.filter((d) => fitsDiet(d, user.diet) && allergenHits(d, user.allergens).length === 0);
  if (!ok.length) return null;

  const timesOf = (list: typeof ok) => new Set(list.map((d) => d.order_id)).size;
  // Rows are newest first and sort is stable, so the more recent one wins a tie.
  const [favourite] = [...Map.groupBy(ok, (d) => d.restaurant_id).values()].sort((a, b) => timesOf(b) - timesOf(a));
  const byDish = [...Map.groupBy(favourite!, (d) => d.id).values()].sort((a, b) => timesOf(b) - timesOf(a));
  const times = timesOf(byDish[0]!);
  const items = byDish.filter((d) => timesOf(d) === times).slice(0, 3);
  return {
    restaurant: { id: favourite![0]!.restaurant_id, name: sanitizeUntrusted(favourite![0]!.restaurant, 80).text },
    items: items.map(([d]) => ({ dish_id: d!.id, name: sanitizeUntrusted(d!.name, 80).text, quantity: d!.quantity })),
    times,
  };
}

const SLOTS = [
  { from: 5, name: 'breakfast', cuisines: ['South Indian', 'Healthy'] },
  { from: 11, name: 'lunch', cuisines: ['North Indian', 'Biryani', 'Healthy', 'Seafood'] },
  { from: 16, name: 'evening snack', cuisines: ['Street Food', 'Desserts'] },
  { from: 19, name: 'dinner', cuisines: ['Biryani', 'North Indian', 'Chinese', 'Seafood'] },
  { from: 23, name: 'late-night bite', cuisines: ['Desserts', 'Street Food', 'Chinese'] },
];
/** The meal that fits the time in India, where every Twiggy city is. */
export function mealSlot(now: Date) {
  const hour = Number(now.toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hour12: false })) % 24;
  return SLOTS.findLast((s) => hour >= s.from) ?? SLOTS.at(-1)!;
}

/** Well-rated safe dishes from open restaurants that suit the time of day. */
export async function getSuggestions(ctx: Ctx, user: User) {
  const slot = mealSlot(ctx.now());
  const pool = await ctx.db.query<Dish & { restaurant: string; cuisine: string }>(
    `SELECT d.*, r.name AS restaurant, r.cuisine FROM dishes d JOIN restaurants r ON r.id = d.restaurant_id
     WHERE r.city = $1 AND r.is_open AND ($2::int IS NULL OR d.price <= $2)
     ORDER BY r.cuisine = ANY($3::text[]) DESC, d.rating DESC, r.rating DESC, d.id`,
    [user.city, user.default_budget, slot.cuisines]);
  const picks: typeof pool = [];
  for (const d of pool) {
    if (!fitsDiet(d, user.diet) || allergenHits(d, user.allergens).length) continue;
    if (picks.some((p) => p.restaurant_id === d.restaurant_id || p.name.split(' (')[0] === d.name.split(' (')[0])) continue;
    picks.push(d);
    if (picks.length === 3) break;
  }
  return {
    meal: slot.name,
    usual: await getUsual(ctx, user),
    dishes: picks.map((d) => ({
      dish_id: d.id, name: sanitizeUntrusted(d.name, 80).text, price: d.price, rating: d.rating, cuisine: d.cuisine,
      restaurant: sanitizeUntrusted(d.restaurant, 80).text,
    })),
  };
}
