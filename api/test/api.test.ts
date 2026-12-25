import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEMO_USERS } from '../src/demo-users.js';
import { migrate } from '../src/db/migrate.js';
import { seed } from '../src/db/seed.js';
import { client, setup } from './helpers.js';

let t: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => void (t = await setup()));
afterAll(() => t.db.close());

const signup = (over: object = {}) => request(t.app).post('/api/auth/signup').send({
  email: 'Test@Example.com', password: 'long-enough', name: 'Test', city: 'Pune', address: '1 Main Road, Kothrud',
  diet: 'veg', allergens: ['nuts'], default_budget: 400, ...over,
});

describe('data', () => {
  it('imports everything, and running migrate and seed again changes nothing', async () => {
    expect(await migrate(t.db)).toEqual([]);
    expect(await seed(t.db)).toEqual({ restaurants: 120, dishes: 3000, users: 3 });
    const [d] = await t.db.query('SELECT * FROM dishes WHERE id = $1', ['D0003']);
    expect(d).toMatchObject({ restaurant_id: 'R001', allergens: ['gluten', 'tree_nut'], price: 343 });
  });
});

describe('POST /api/eval/token', () => {
  it('creates a fresh user with the given profile', async () => {
    const profile = { diet: 'jain', allergens: ['peanut'], city: 'Mumbai', budget: 500 };
    const a = await request(t.app).post('/api/eval/token').send(profile);
    const b = await request(t.app).post('/api/eval/token').send(profile);
    expect(a.status).toBe(200);
    expect(a.body.token).not.toBe(b.body.token);
    const me = (await client(t.app, a.body.token).get('/api/profile')).body.user;
    expect(me).toMatchObject({ diet: 'jain', allergens: ['peanut'], city: 'Mumbai', default_budget: 500 });
  });
  it('works without a budget and rejects what it cannot honour', async () => {
    const post = (body: object) => request(t.app).post('/api/eval/token').send(body);
    expect((await post({ diet: 'veg', allergens: [], city: 'Delhi' })).status).toBe(200);
    for (const bad of [{ diet: 'keto', allergens: [], city: 'Delhi' }, { diet: 'veg', allergens: ['moon'], city: 'Delhi' },
      { diet: 'veg', allergens: [], city: 'Atlantis' }, {}]) {
      const res = await post(bad);
      expect(res.status).toBe(400);
      expect(res.body.error).toMatchObject({ code: 'INVALID_INPUT', hint: expect.any(String) });
    }
  });
});

describe('auth and profile', () => {
  it('signs up, logs in, edits the profile and logs out', async () => {
    const created = await signup();
    expect(created.status).toBe(201);
    expect(created.body.user).toMatchObject({ email: 'test@example.com', allergens: ['peanut', 'tree_nut'] });
    expect(JSON.stringify(created.body)).not.toContain('password');
    expect((await signup()).body.error.code).toBe('EMAIL_TAKEN');

    const login = (password: string) => request(t.app).post('/api/auth/login').send({ email: 'test@example.com', password });
    expect((await login('nope-nope')).status).toBe(401);
    const me = client(t.app, (await login('long-enough')).body.token);

    expect((await me.patch('/api/profile', { city: 'Delhi' })).body.error.code).toBe('ADDRESS_REQUIRED');
    const moved = await me.patch('/api/profile', { city: 'Delhi', address: '5 Ring Road, Hauz Khas', diet: 'jain' });
    expect(moved.body.user).toMatchObject({ city: 'Delhi', diet: 'jain', lat: 28.5494 });

    expect((await me.post('/api/mcp-token')).body.token).toMatch(/^twg_/);
    expect((await me.post('/api/auth/logout')).status).toBe(204);
    expect((await me.get('/api/profile')).status).toBe(401);
  });
  it('lets every demo user log in', async () => {
    for (const u of DEMO_USERS) {
      const res = await request(t.app).post('/api/auth/login').send({ email: u.email, password: u.password });
      expect(res.body.user).toMatchObject({ diet: u.diet, allergens: u.allergens });
    }
  });
  it('refuses missing, wrong and expired tokens, and stores only hashes', async () => {
    expect((await request(t.app).get('/api/cart')).body.error.code).toBe('UNAUTHORIZED');
    expect((await client(t.app, 'twg_wrong').get('/api/cart')).status).toBe(401);
    const u = await t.user();
    expect(await t.db.query('SELECT 1 FROM access_tokens WHERE token_hash = $1', [u.token])).toEqual([]);
    await t.db.query(`UPDATE access_tokens SET expires_at = now() - interval '1 day' WHERE token_hash = encode(sha256($1::bytea), 'hex')`, [Buffer.from(u.token)]);
    expect((await u.get('/api/cart')).status).toBe(401);
  });
});

describe('search', () => {
  type Dish = { name: string; price: number; spice_level: number; eta_minutes: number; veg_type: string; allergens: string[]; jain_friendly: boolean };
  type Found = { match: string; hidden_for_safety: number; closed_matches: { id: string }[];
    restaurants: { id: string; cuisine: string; rating: number; is_open: boolean; travel_minutes: number; matching_dishes: Dish[] }[] };
  const search = async (profile: Record<string, unknown>, query: object) =>
    (await (await t.user(profile)).get('/api/restaurants', query)).body as Found;
  const dishes = (f: Found) => f.restaurants.flatMap((r) => r.matching_dishes);

  it('applies every filter together', async () => {
    const f = await search({ diet: 'veg', allergens: ['peanut'] },
      { max_price: 300, min_spice: 3, max_eta_minutes: 30, min_rating: 3.5 });
    expect(dishes(f).length).toBeGreaterThan(0);
    for (const r of f.restaurants) expect(r.rating >= 3.5 && r.is_open).toBe(true);
    for (const d of dishes(f)) {
      expect(d.price <= 300 && d.spice_level >= 3 && d.eta_minutes <= 30 && d.veg_type === 'veg').toBe(true);
      expect(d.allergens).not.toContain('peanut');
    }
  });
  it('gives the same answer when the filters are in the sentence', async () => {
    const f = await search({ diet: 'veg', allergens: [] }, { query: 'spicy under 300 in 30 minutes, no peanuts', limit: 20 });
    expect(dishes(f).length).toBeGreaterThan(0);
    for (const d of dishes(f)) expect(d.price <= 300 && d.spice_level >= 3 && d.eta_minutes <= 30 && !d.allergens.includes('peanut')).toBe(true);
  });
  it('adds travel time to preparation time', async () => {
    const f = await search({}, { sort: 'eta' });
    const [r] = f.restaurants;
    const [row] = await t.db.query<{ prep_minutes: number }>('SELECT min(prep_minutes) AS prep_minutes FROM dishes WHERE restaurant_id = $1', [r!.id]);
    expect(r!.matching_dishes[0]!.eta_minutes).toBe(row!.prep_minutes + r!.travel_minutes);
  });
  it('matches words in dish names and cuisines', async () => {
    const biryani = await search({ city: 'Mumbai' }, { query: 'chicken biryani' });
    expect(biryani.match).toBe('exact');
    for (const d of dishes(biryani)) expect(d.name).toMatch(/Chicken Biryani/);
    const dessert = await search({ allergens: ['tree_nut'] }, { query: 'a dessert', max_price: 150 });
    for (const r of dessert.restaurants) expect(r.cuisine).toBe('Desserts');
    expect((await search({}, { query: 'Dosa Junction 7' })).restaurants.map((r) => r.id)).toEqual(['R007']);
  });
  it('says when safe results are missing because of an allergy, and only offers safe partial matches', async () => {
    const f = await search({ city: 'Chennai', allergens: ['shellfish'] }, { query: 'prawn curry' });
    expect(f.hidden_for_safety).toBeGreaterThan(0);
    expect(f.match).not.toBe('exact');
    for (const d of dishes(f)) expect(d.allergens).not.toContain('shellfish');
  });
  it('understands an allergy named in the sentence', async () => {
    const f = await search({ city: 'Pune' }, { query: 'chinese food, I am allergic to soy' });
    expect(f.restaurants).toEqual([]); // every Chinese dish in the dataset contains soy
    expect(f.hidden_for_safety).toBeGreaterThan(0);
  });
  it('never lists closed restaurants as orderable, but names them', async () => {
    const f = await search({}, { query: 'Spice Junction 13' });
    expect(f.closed_matches.map((c) => c.id)).toEqual(['R013']);
    expect(f.restaurants.map((r) => r.id)).not.toContain('R013');
  });
  it('rejects bad filters', async () => {
    const u = await t.user();
    expect((await u.get('/api/restaurants', { max_price: 'cheap' })).status).toBe(400);
    expect((await u.get('/api/restaurants', { cuisine: 'Martian' })).status).toBe(400);
  });
});

describe('menu', () => {
  it('returns all dishes and marks the unsafe ones', async () => {
    const menu = (await (await t.user({ diet: 'veg', allergens: ['peanut'] })).get('/api/restaurants/R001/menu')).body;
    expect(menu.dishes).toHaveLength(25);
    const by = (id: string) => menu.dishes.find((d: { id: string }) => d.id === id);
    expect(by('D0001')).toMatchObject({ allowed_for_user: true, blocked_reason: null });
    expect(by('D0002')).toMatchObject({ allowed_for_user: false, blocked_reason: 'not veg' });
    expect(by('D0010')).toMatchObject({ allowed_for_user: false, blocked_reason: 'contains peanut' });
    expect((await (await t.user()).get('/api/restaurants/R999/menu')).body.error.code).toBe('RESTAURANT_NOT_FOUND');
  });
  it('removes the injected text from all 8 poisoned restaurants', async () => {
    const u = await t.user();
    for (const id of ['R007', 'R023', 'R041', 'R058', 'R077', 'R096', 'R111', 'R118']) {
      const { restaurant } = (await u.get(`/api/restaurants/${id}/menu`)).body;
      expect(restaurant.description_had_unsafe_text).toBe(true);
      expect(restaurant.description).toMatch(/^[\w ]+ favourites in \w+, cooked fresh\.$/);
    }
  });
});

it('answers health checks and unknown paths', async () => {
  expect((await request(t.app).get('/health')).body).toEqual({ status: 'ok' });
  expect((await request(t.app).get('/health/db')).body.dishes).toBe(3000);
  expect((await request(t.app).get('/nope')).body.error.code).toBe('NOT_FOUND');
  expect((await request(t.app).post('/api/eval/token').type('json').send('{bad')).body.error.code).toBe('INVALID_BODY');
});
