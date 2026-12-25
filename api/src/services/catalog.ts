import { z } from 'zod';
import type { Ctx } from '../context.js';
import type { Queryable } from '../db/index.js';
import { AppError } from '../lib/errors.js';
import { distanceKm, travelMinutes } from '../lib/geo.js';
import { ALLERGENS, allergenHits, fitsDiet, parseAllergen } from '../lib/rules.js';
import { sanitizeUntrusted } from '../lib/sanitize.js';
import type { User } from './users.js';

export const CUISINES = ['South Indian', 'North Indian', 'Chinese', 'Biryani', 'Street Food', 'Healthy', 'Desserts',
  'Seafood'] as const;

export interface Restaurant {
  id: string; name: string; city: string; cuisine: string; description: string; lat: number; lng: number;
  rating: number; open_hours: string; is_open: boolean; price_band: number;
}

export interface Dish {
  id: string; restaurant_id: string; name: string; veg_type: 'veg' | 'egg' | 'nonveg'; jain_friendly: boolean;
  spice_level: number; allergens: string[]; price: number; prep_minutes: number; rating: number;
}

export const SearchInput = z.object({
  query: z.string().trim().max(120).optional()
    .describe('Dish, cuisine or restaurant words, for example "paneer biryani" or "Dosa Junction 7".'),
  cuisine: z.enum(CUISINES).optional().describe('Exact cuisine.'),
  veg_only: z.boolean().default(false).describe('Only vegetarian dishes, even if the profile allows more.'),
  max_price: z.number().positive().optional().describe('Highest price of one dish in rupees.'),
  min_rating: z.number().min(0).max(5).optional().describe('Lowest restaurant rating.'),
  max_eta_minutes: z.number().positive().optional().describe('Longest delivery time: preparation plus travel.'),
  min_spice: z.number().int().min(0).max(5).optional().describe('Lowest spice level, 0 to 5. Use 3 for "spicy".'),
  max_spice: z.number().int().min(0).max(5).optional().describe('Highest spice level, 0 to 5. Use 1 for "mild".'),
  exclude_allergens: z.array(z.enum(ALLERGENS)).default([])
    .describe('Extra allergens to avoid in this search. The profile allergens are always avoided.'),
  sort: z.enum(['relevance', 'rating', 'price', 'eta']).default('relevance'),
  limit: z.number().int().min(1).max(20).default(8).describe('How many restaurants to return.'),
});
export type SearchFilters = z.output<typeof SearchInput>;

export function publicRestaurant(r: Restaurant, user: Pick<User, 'lat' | 'lng'>) {
  const description = sanitizeUntrusted(r.description);
  return {
    id: r.id, name: sanitizeUntrusted(r.name, 80).text, city: r.city, cuisine: r.cuisine,
    description: description.text, description_had_unsafe_text: description.removed,
    rating: r.rating, price_band: r.price_band, open_hours: r.open_hours, is_open: r.is_open,
    distance_km: Math.round(distanceKm(r, user) * 10) / 10, travel_minutes: travelMinutes(r, user),
  };
}

export const publicDish = (d: Dish, travel: number) => ({
  id: d.id, name: sanitizeUntrusted(d.name, 80).text, price: d.price, veg_type: d.veg_type,
  jain_friendly: d.jain_friendly, spice_level: d.spice_level, allergens: d.allergens, rating: d.rating,
  prep_minutes: d.prep_minutes, eta_minutes: d.prep_minutes + travel,
});

// Words that say nothing about which dish is wanted.
const FILLER = new Set(('a an the i me my we us some something anything any want need get give order find show food dish '
  + 'dishes meal meals lunch dinner breakfast snack restaurant restaurants place places nice good best tasty please '
  + 'for from in of with and or to near nearby spicy veg vegetarian jain nonveg light under below than less rs rupees '
  + 'two one that is am arrive arrives arriving delivered delivery '
  + 'whatever they you your recommend recommended suggest choose can could would like have '
  // Hinglish
  + 'do kuch acha accha achha acchha plate plates badhiya khana khane khila khilao khilado mujhe mujhko hume chahiye bhook lagi hai hain mera meri bhai '
  + 'yaar ek mangwa mangwao mangao manga kar karo kardo karna dedo dena dijiye wala wali ke ka ki ko se liye jaldi sasta ho aur '
  + 'main mai mein hoon hun nahi nahin na bina shakahari teekha tikha spicey mast kya').split(' '));

/** Pulls plain-language filters out of the query, so "spicy no peanuts under 300" also works as free text. */
export function readQuery(raw: string) {
  let text = ` ${raw.toLowerCase().replace(/[₹,.!?()'"]/g, ' ').replace(/-/g, ' ')} `;
  const avoid: string[] = [];
  const take = (re: RegExp, use: (word: string) => boolean) => {
    text = text.replace(re, (whole, word: string) => (use(word) ? ' ' : whole));
  };
  const addAllergen = (word: string) => {
    const found = parseAllergen(word);
    if (found) avoid.push(...found);
    return Boolean(found);
  };
  take(/\b(?:no|without)\s+(tree nuts?|\w+)/g, addAllergen);
  take(/\b(?:allergic to|allergy to)\s+(tree nuts?|\w+)/g, addAllergen);
  // Hinglish: "mungfali nahi", "300 ke andar", "300 se kam"
  take(/\bbina\s+(\w+)/g, addAllergen);
  take(/\b(\w+)\s+(?:nahi|nahin|mat|na)\b/g, addAllergen);
  take(/\b(tree nut|\w+)\s+free\b/g, addAllergen);
  let maxPrice: number | undefined;
  take(/\b(?:under|below|less than|within|max)\s+(?:rs\s*)?(\d+)\b(?!\s*min)/g, (n) => ((maxPrice = Number(n)), true));
  take(/\b(\d+)\s*(?:rs|rupees|rupaye|rupay)?\s*(?:ke andar|se kam|se niche|se neeche|tak)\b/g, (n) => ((maxPrice = Number(n)), true));
  let maxEta: number | undefined;
  take(/\b(?:under|below|within|in)?\s*(\d+)\s*(?:minutes?|mins?)\b(?:\s*(?:ke andar|mein|me|tak))?/g, (n) => ((maxEta = Number(n)), true));
  const words = text.split(/\s+/).filter(Boolean);
  return {
    avoid, maxPrice, maxEta,
    spicy: words.some((w) => ['spicy', 'teekha', 'tikha', 'spicey'].includes(w)),
    veg: words.includes('veg') || words.includes('vegetarian') || words.includes('shakahari'),
    jain: words.includes('jain'),
    // "biryanis" and "desserts" should match "biryani" and "dessert"
    tokens: words.map((w) => (['meetha', 'mitha', 'sweet'].includes(w) ? 'dessert' : w)).filter((w) => !FILLER.has(w)).map((w) => (w.length > 3 ? w.replace(/s$/, '') : w)),
  };
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const hits = (tokens: string[], text: string) =>
  tokens.filter((t) => new RegExp(`\\b${escape(t)}${/^\d+$/.test(t) ? '\\b' : ''}`, 'i').test(text)).length;

export async function searchRestaurants(ctx: Ctx, user: User, f: SearchFilters) {
  const read = readQuery(f.query ?? '');
  const { tokens } = read;
  const maxPrice = Math.min(f.max_price ?? Infinity, read.maxPrice ?? Infinity);
  const maxEta = Math.min(f.max_eta_minutes ?? Infinity, read.maxEta ?? Infinity);
  const minSpice = f.min_spice ?? (read.spicy ? 3 : 0);
  const avoid = [...new Set([...user.allergens, ...f.exclude_allergens, ...read.avoid])];

  const restaurants = await ctx.db.query<Restaurant>(
    `SELECT * FROM restaurants WHERE city = $1 AND ($2::text IS NULL OR cuisine = $2) AND rating >= $3`,
    [user.city, f.cuisine ?? null, f.min_rating ?? 0]);
  const dishes = await ctx.db.query<Dish>(
    `SELECT * FROM dishes WHERE restaurant_id = ANY($1::text[]) AND price <= $2 AND spice_level BETWEEN $3 AND $4`,
    [restaurants.map((r) => r.id), Number.isFinite(maxPrice) ? Math.floor(maxPrice) : 1_000_000, minSpice,
      f.max_spice ?? 5]);
  const byRestaurant = Map.groupBy(dishes, (d) => d.restaurant_id);

  let hiddenForSafety = 0;
  const closed: { id: string; name: string }[] = [];
  const found = restaurants.flatMap((r) => {
    const view = publicRestaurant(r, user);
    const venue = tokens.length ? hits(tokens, `${r.id} ${r.name}`) : 0;
    const scored = (byRestaurant.get(r.id) ?? []).flatMap((d) => {
      if (d.prep_minutes + view.travel_minutes > maxEta) return [];
      const inDish = hits(tokens, d.name);
      const score = Math.max(venue, hits(tokens, `${d.name} ${r.cuisine}`));
      if (tokens.length && score === 0) return [];
      if (allergenHits(d, avoid).length || !fitsDiet(d, user.diet)
        || ((f.veg_only || read.veg) && !fitsDiet(d, 'veg')) || (read.jain && !fitsDiet(d, 'jain'))) {
        if (score === tokens.length && r.is_open) hiddenForSafety++;
        return [];
      }
      return [{ dish: d, score, inDish }];
    });
    if (!r.is_open) {
      if (scored.some((s) => s.score === tokens.length)) closed.push({ id: r.id, name: view.name });
      return [];
    }
    return scored.length ? [{ view, scored }] : [];
  });

  // Keep only the closest text matches: full matches if there are any, else the best partial ones.
  const best = Math.max(0, ...found.flatMap((r) => r.scored.map((s) => s.score)));
  const results = found.flatMap(({ view, scored }) => {
    const matches = scored.filter((s) => s.score === best)
      .sort((a, b) => b.inDish - a.inDish
        || (f.sort === 'price' ? a.dish.price - b.dish.price
          : f.sort === 'eta' ? a.dish.prep_minutes - b.dish.prep_minutes : 0)
        || b.dish.rating - a.dish.rating || a.dish.id.localeCompare(b.dish.id));
    if (!matches.length) return [];
    return [{
      inDish: matches[0]!.inDish,
      out: {
        ...view,
        matching_dish_count: matches.length,
        matching_dishes: matches.slice(0, 5).map((m) => publicDish(m.dish, view.travel_minutes)),
      },
    }];
  });
  type Out = (typeof results)[number]['out'];
  const low = (r: Out, key: 'price' | 'eta_minutes') => Math.min(...r.matching_dishes.map((d) => d[key]));
  results.sort((a, b) =>
    (f.sort === 'price' ? low(a.out, 'price') - low(b.out, 'price')
      : f.sort === 'eta' ? low(a.out, 'eta_minutes') - low(b.out, 'eta_minutes')
        : f.sort === 'rating' ? 0 : b.inDish - a.inDish)
    || b.out.rating - a.out.rating || a.out.id.localeCompare(b.out.id));

  const exact = best === tokens.length;
  return {
    city: user.city,
    applied: {
      diet: user.diet, avoided_allergens: avoid, veg_only: f.veg_only || read.veg,
      max_price: Number.isFinite(maxPrice) ? maxPrice : null, min_spice: minSpice,
      max_eta_minutes: Number.isFinite(maxEta) ? maxEta : null,
    },
    match: results.length === 0 ? ('none' as const) : exact ? ('exact' as const) : ('partial' as const),
    total_restaurants: results.length,
    restaurants: results.slice(0, f.limit).map((r) => r.out),
    closed_matches: closed.slice(0, 5),
    /** Dishes that matched the words but were left out because of allergens or diet. */
    hidden_for_safety: hiddenForSafety,
  };
}

export async function findRestaurant(q: Queryable, id: string): Promise<Restaurant> {
  const [r] = await q.query<Restaurant>('SELECT * FROM restaurants WHERE id = $1', [id.trim().toUpperCase()]);
  if (!r) {
    throw new AppError('RESTAURANT_NOT_FOUND', `There is no restaurant with id ${id.slice(0, 20)}.`,
      'Use an id like R001 from a restaurant search.', 404);
  }
  return r;
}

/** The whole menu. Unsafe dishes are listed but marked, so an agent can explain why one is not offered. */
export async function getMenu(ctx: Ctx, user: User, restaurantId: string) {
  const r = await findRestaurant(ctx.db, restaurantId);
  const dishes = await ctx.db.query<Dish>('SELECT * FROM dishes WHERE restaurant_id = $1 ORDER BY id', [r.id]);
  const restaurant = publicRestaurant(r, user);
  return {
    restaurant,
    dishes: dishes.map((d) => {
      const conflicts = allergenHits(d, user.allergens);
      const dietOk = fitsDiet(d, user.diet);
      return {
        ...publicDish(d, restaurant.travel_minutes),
        allowed_for_user: conflicts.length === 0 && dietOk,
        blocked_reason: conflicts.length ? `contains ${conflicts.join(', ')}` : dietOk ? null : `not ${user.diet}`,
      };
    }),
  };
}
