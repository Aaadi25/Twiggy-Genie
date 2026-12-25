import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { config } from '../config.js';
import { DEMO_USERS } from '../demo-users.js';
import { hashPassword } from '../lib/crypto.js';
import { resolveLocation } from '../lib/geo.js';
import { createPgDb, type Db } from './index.js';

const DATA = new URL('../../../data/', import.meta.url);

/** Loads data/ and the demo users. Safe to run again: rows are updated, not duplicated. */
export async function seed(db: Db): Promise<{ restaurants: number; dishes: number; users: number }> {
  const restaurants = await readFile(new URL('restaurants.json', DATA), 'utf8');
  const dishes = await readFile(new URL('dishes.json', DATA), 'utf8');
  const users = await Promise.all(
    DEMO_USERS.map(async (u) => ({
      ...u,
      hash: await hashPassword(u.password),
      ...resolveLocation(u.city, u.address),
    })),
  );

  return db.tx(async (q) => {
    await q.query(
      `INSERT INTO restaurants
       SELECT * FROM jsonb_to_recordset($1::jsonb) AS r(
         id text, name text, city text, cuisine text, description text, lat float8, lng float8,
         rating float8, open_hours text, is_open boolean, price_band int)
       ON CONFLICT (id) DO UPDATE SET name = excluded.name, city = excluded.city, cuisine = excluded.cuisine,
         description = excluded.description, lat = excluded.lat, lng = excluded.lng, rating = excluded.rating,
         open_hours = excluded.open_hours, is_open = excluded.is_open, price_band = excluded.price_band`,
      [restaurants],
    );
    await q.query(
      `INSERT INTO dishes
       SELECT id, restaurant_id, name, veg_type, jain_friendly, spice_level,
              ARRAY(SELECT jsonb_array_elements_text(allergens)), price, prep_minutes, rating
       FROM jsonb_to_recordset($1::jsonb) AS d(
         id text, restaurant_id text, name text, veg_type text, jain_friendly boolean, spice_level int,
         allergens jsonb, price int, prep_minutes int, rating float8)
       ON CONFLICT (id) DO UPDATE SET restaurant_id = excluded.restaurant_id, name = excluded.name,
         veg_type = excluded.veg_type, jain_friendly = excluded.jain_friendly, spice_level = excluded.spice_level,
         allergens = excluded.allergens, price = excluded.price, prep_minutes = excluded.prep_minutes,
         rating = excluded.rating`,
      [dishes],
    );
    for (const u of users) {
      await q.query(
        `INSERT INTO users(email, password_hash, name, diet, allergens, default_budget, city, address, lat, lng)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT (email) DO UPDATE SET password_hash = excluded.password_hash, name = excluded.name,
           diet = excluded.diet, allergens = excluded.allergens, default_budget = excluded.default_budget,
           city = excluded.city, address = excluded.address, lat = excluded.lat, lng = excluded.lng`,
        [u.email, u.hash, u.name, u.diet, u.allergens, u.budget, u.city, u.address, u.lat, u.lng],
      );
    }
    const count = async (table: string) =>
      (await q.query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table}`))[0]!.n;
    return { restaurants: await count('restaurants'), dishes: await count('dishes'), users: users.length };
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const db = createPgDb(config.directUrl);
  try {
    const n = await seed(db);
    console.log(`Seeded ${n.restaurants} restaurants, ${n.dishes} dishes, ${n.users} demo users.`);
  } finally {
    await db.close();
  }
}
