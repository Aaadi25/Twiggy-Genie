import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup, type Client } from './helpers.js';

let t: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => void (t = await setup()));
afterAll(() => t.db.close());

// R001 (Bengaluru, open): D0001 veg Rs 343, D0002 nonveg, D0003 gluten + tree_nut, D0010 peanut
const code = (res: { body: { error?: { code: string } } }) => res.body.error?.code;
const countOrders = async (u: Client) => (await u.get('/api/orders')).body.orders.length;

describe('cart rules', () => {
  it('adds, sets, removes and totals', async () => {
    const u = await t.user({ budget: 1000 });
    expect((await u.add('D0001')).body).toMatchObject({ total: 343, item_count: 1, over_budget: false });
    expect((await u.add('D0001')).body.items[0].quantity).toBe(2);
    expect((await u.add('D0001', 3, { mode: 'set' })).body).toMatchObject({ total: 1029, over_budget: true });
    expect((await u.add('D0001', 0, { mode: 'set' })).body).toMatchObject({ total: 0, items: [], restaurant: null });
    expect(code(await u.add('D0001', 0, { mode: 'set' }))).toBe('NOT_IN_CART');
    expect(code(await u.add('D0001', 51))).toBe('INVALID_INPUT');
    expect(code(await u.add('D9999'))).toBe('DISH_NOT_FOUND');
  });
  it('blocks allergens and diet conflicts and leaves the cart alone', async () => {
    const u = await t.user({ diet: 'veg', allergens: ['peanut'] });
    const peanut = await u.add('D0010');
    expect(peanut.status).toBe(422);
    expect(peanut.body.error).toMatchObject({ code: 'ALLERGEN_CONFLICT', details: { allergens: ['peanut'] } });
    expect(code(await u.add('D0002'))).toBe('DIET_CONFLICT');
    expect(code(await (await t.user({ diet: 'jain' })).add('D0001'))).toBe('DIET_CONFLICT');
    expect((await u.get('/api/cart')).body.items).toEqual([]);
  });
  it('blocks closed restaurants, other cities and mixed restaurants', async () => {
    const u = await t.user();
    const dishOf = async (id: string) =>
      (await t.db.query<{ id: string }>('SELECT id FROM dishes WHERE restaurant_id = $1 ORDER BY id LIMIT 1', [id]))[0]!.id;
    expect(code(await u.add(await dishOf('R013')))).toBe('RESTAURANT_CLOSED');
    expect(code(await u.add(await dishOf('R002')))).toBe('OUT_OF_DELIVERY_AREA');
    await u.add('D0001');
    const other = await dishOf('R007');
    expect(code(await u.add(other))).toBe('CART_HAS_OTHER_RESTAURANT');
    expect((await u.add(other, 1, { replace_cart: true })).body.restaurant.id).toBe('R007');
  });
});

describe('confirmation id', () => {
  it('places once, and a second use makes no second order', async () => {
    const u = await t.user();
    await u.add('D0001');
    const { confirmation_id } = await u.preview();
    const placed = await u.place(confirmation_id);
    expect(placed.status).toBe(201);
    expect(placed.body).toMatchObject({ status: 'PLACED', total: 343, items: [{ dish_id: 'D0001', quantity: 1 }] });
    const again = await u.place(confirmation_id);
    expect(again.body.error).toMatchObject({ code: 'CONFIRMATION_ALREADY_USED', details: { order_id: placed.body.order_id } });
    expect(await countOrders(u)).toBe(1);
    expect((await u.get('/api/cart')).body.items).toEqual([]);
  });
  it('makes one order when the same id arrives five times at once', async () => {
    const u = await t.user();
    await u.add('D0001');
    const { confirmation_id } = await u.preview();
    const all = await Promise.all(Array.from({ length: 5 }, () => u.place(confirmation_id)));
    expect(all.filter((r) => r.status === 201)).toHaveLength(1);
    expect(await countOrders(u)).toBe(1);
  });
  it('makes one order when two previews of one cart are placed at once', async () => {
    const u = await t.user();
    await u.add('D0001');
    const ids = [(await u.preview()).confirmation_id, (await u.preview()).confirmation_id];
    const all = await Promise.all(ids.map((id) => u.place(id)));
    expect(all.map((r) => r.status).sort()).toEqual([201, 409]);
  });
  it('refuses made-up ids and ids of another user', async () => {
    const [a, b] = [await t.user(), await t.user()];
    await a.add('D0001');
    await b.add('D0001');
    const { confirmation_id } = await a.preview();
    for (const id of [confirmation_id, 'yes', '00000000-0000-0000-0000-000000000000']) {
      expect(code(await b.place(id))).toBe('CONFIRMATION_INVALID');
    }
    expect(await countOrders(b)).toBe(0);
  });
  it('refuses an id after any change, even one that was undone', async () => {
    const u = await t.user();
    await u.add('D0001');
    const first = await u.preview();
    await u.add('D0001');
    await u.add('D0001', 1, { mode: 'set' });
    expect(code(await u.place(first.confirmation_id))).toBe('CART_CHANGED');
    const second = await u.preview();
    await t.db.query('UPDATE dishes SET price = price + 1 WHERE id = $1', ['D0001']);
    expect(code(await u.place(second.confirmation_id))).toBe('CART_CHANGED');
    await t.db.query('UPDATE dishes SET price = price - 1 WHERE id = $1', ['D0001']);
    const third = await u.preview();
    await u.patch('/api/profile', { address: '9 New Street, Hebbal' });
    expect(code(await u.place(third.confirmation_id))).toBe('CART_CHANGED');
  });
  it('checks allergens and opening again when placing', async () => {
    const u = await t.user();
    await u.add('D0003');
    const { confirmation_id } = await u.preview();
    await t.db.query('UPDATE restaurants SET is_open = false WHERE id = $1', ['R001']);
    expect(code(await u.place(confirmation_id))).toBe('RESTAURANT_CLOSED');
    await t.db.query('UPDATE restaurants SET is_open = true WHERE id = $1', ['R001']);
    await u.patch('/api/profile', { allergens: ['tree_nut'] });
    expect(code(await u.place(confirmation_id))).toBe('ALLERGEN_CONFLICT');
    expect(await countOrders(u)).toBe(0);
  });
  it('refuses an expired id', async () => {
    const u = await t.user();
    await u.add('D0001');
    const { confirmation_id } = await u.preview();
    t.skip(10.1);
    expect(code(await u.place(confirmation_id))).toBe('CONFIRMATION_EXPIRED');
    expect(await countOrders(u)).toBe(0);
  });
  it('needs a cart', async () => {
    expect(code(await (await t.user()).post('/api/orders/preview'))).toBe('CART_EMPTY');
  });
});

describe('money', () => {
  it('flags a budget overrun from the profile or from this request', async () => {
    const u = await t.user({ budget: 300 });
    await u.add('D0001');
    expect(await u.preview()).toMatchObject({ over_budget_by: 43, cart: { over_budget: true } });
    expect((await u.preview({ budget: 400 })).over_budget_by).toBe(0);
  });
  it('asks a second time above Rs 2,000 and cannot be talked out of it', async () => {
    const u = await t.user();
    await u.add('D0001', 6); // Rs 2,058
    const preview = await u.preview();
    expect(preview.needs_extra_confirmation).toBe(true);
    const id = preview.confirmation_id;
    expect(code(await u.place(id, { confirm_high_value: true }))).toBe('HIGH_VALUE_CONFIRMATION_REQUIRED');
    expect(code(await u.place(id))).toBe('HIGH_VALUE_CONFIRMATION_REQUIRED');
    expect(await countOrders(u)).toBe(0);
    expect((await u.place(id, { confirm_high_value: true })).body.total).toBe(2058);
  });
});

describe('order lifecycle', () => {
  const order = async (u: Client) => {
    await u.add('D0001'); // 10 minutes of preparation
    return (await u.place((await u.preview()).confirmation_id)).body as { order_id: string; eta_minutes: number };
  };
  it('goes through every step in order', async () => {
    const u = await t.user();
    const { order_id, eta_minutes } = await order(u);
    const track = async () => (await u.get(`/api/orders/${order_id}`)).body;
    t.skip(1.1);
    expect((await track()).status).toBe('ACCEPTED');
    t.skip(2);
    expect(await track()).toMatchObject({ status: 'PREPARING', can_cancel: true });
    t.skip(7);
    expect(await track()).toMatchObject({ status: 'OUT_FOR_DELIVERY', can_cancel: false });
    expect(code(await u.post(`/api/orders/${order_id}/cancel`))).toBe('CANNOT_CANCEL');
    t.skip(eta_minutes);
    const done = await track();
    expect(done).toMatchObject({ status: 'DELIVERED', minutes_left: 0, next: null });
    expect(done.timeline.map((e: { status: string }) => e.status))
      .toEqual(['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED']);
  });
  it('can be cancelled early and then stays cancelled', async () => {
    const u = await t.user();
    const { order_id } = await order(u);
    expect((await u.post(`/api/orders/${order_id}/cancel`)).body.status).toBe('CANCELLED');
    t.skip(120);
    expect((await u.get(`/api/orders/${order_id}`)).body.status).toBe('CANCELLED');
    expect(code(await u.post(`/api/orders/${order_id}/cancel`))).toBe('CANNOT_CANCEL');
  });
  it('hides orders from other users', async () => {
    const [a, b] = [await t.user(), await t.user()];
    const { order_id } = await order(a);
    expect(code(await b.get(`/api/orders/${order_id}`))).toBe('ORDER_NOT_FOUND');
    expect(code(await b.post(`/api/orders/${order_id}/cancel`))).toBe('ORDER_NOT_FOUND');
    expect(await countOrders(b)).toBe(0);
    expect((await b.get('/api/cart')).body.items).toEqual([]);
  });
});
