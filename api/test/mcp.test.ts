import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setup } from './helpers.js';
import { listen, mcpClient } from './mcp-client.js';

let t: Awaited<ReturnType<typeof setup>>;
let http: Awaited<ReturnType<typeof listen>>;
beforeAll(async () => {
  t = await setup();
  http = await listen(t.app);
});
afterAll(async () => {
  http.close();
  await t.db.close();
});
const agent = async (profile: Record<string, unknown> = {}) => mcpClient(http.url, (await t.user(profile)).token);

describe('MCP contract', () => {
  it('offers exactly the 8 required tools, each fully described and typed', async () => {
    const { tools, client } = await agent();
    expect(tools.map((x) => x.name)).toEqual(['search_restaurants', 'get_menu', 'add_to_cart', 'view_cart',
      'preview_order', 'place_order', 'track_order', 'cancel_order']);
    for (const x of tools) {
      expect(x.description!.length).toBeGreaterThan(60);
      expect(x.inputSchema.type).toBe('object');
      expect(Object.keys(x.outputSchema!.properties!).length).toBeGreaterThan(2);
      for (const [field, schema] of Object.entries(x.inputSchema.properties ?? {})) {
        if (field !== 'sort') expect(schema, `${x.name}.${field}`).toHaveProperty('description');
      }
    }
    expect(tools.find((x) => x.name === 'place_order')!.inputSchema.required).toEqual(['confirmation_id']);
    expect(client.getInstructions()).toContain('wait for the user to say yes');
  });

  it('orders the example from the brief from start to finish', async () => {
    const a = await agent({ diet: 'veg', allergens: ['peanut'], budget: 300 });
    const found = await a.call('search_restaurants', { min_spice: 3, max_price: 300, max_eta_minutes: 30 });
    const dish = found.restaurants[0].matching_dishes[0];
    expect(dish.price <= 300 && dish.eta_minutes <= 30 && dish.spice_level >= 3).toBe(true);

    const cart = await a.call('add_to_cart', { dish_id: dish.id });
    expect(cart).toMatchObject({ ok: true, total: dish.price, eta_minutes: dish.eta_minutes, over_budget: false });
    expect(await a.call('view_cart')).toEqual(cart);

    const preview = await a.call('preview_order');
    expect(preview.warnings).toEqual([]);
    const order = await a.call('place_order', { confirmation_id: preview.confirmation_id });
    expect(order).toMatchObject({ ok: true, status: 'PLACED', total: dish.price });
    t.skip(1.5);
    expect(await a.call('track_order', { order_id: order.order_id })).toMatchObject({ status: 'ACCEPTED' });
    expect(await a.call('cancel_order', { order_id: order.order_id })).toMatchObject({ status: 'CANCELLED', can_cancel: false });
  });

  it('edits a cart: make it two, swap, remove', async () => {
    const a = await agent();
    await a.call('add_to_cart', { dish_id: 'D0001' });
    expect((await a.call('add_to_cart', { dish_id: 'D0001', quantity: 2, mode: 'set' })).item_count).toBe(2);
    await a.call('add_to_cart', { dish_id: 'D0001', quantity: 0, mode: 'set' });
    expect((await a.call('add_to_cart', { dish_id: 'D0005' })).items.map((i: { dish_id: string }) => i.dish_id)).toEqual(['D0005']);
  });

  it('works on R001 and D0001, and accepts lower-case ids and null for "not given"', async () => {
    const a = await agent();
    const menu = await a.call('get_menu', { restaurant_id: 'r001' });
    expect(menu.dishes).toHaveLength(25);
    expect(menu.dishes[0].id).toBe('D0001');
    expect((await a.call('add_to_cart', { dish_id: 'd0001', quantity: null })).item_count).toBe(1);
    expect((await a.call('search_restaurants', { query: null, max_price: 200 })).ok).toBe(true);
  });

  it('gives every error the same shape', async () => {
    const a = await agent();
    const errors = await Promise.all([
      a.call('add_to_cart', { dish_id: 'D0001', quantity: 'two' }), a.call('add_to_cart'), a.call('get_menu', { restaurant_id: 'R999' }),
      a.call('preview_order'), a.call('track_order'), a.call('order_pizza'),
    ]);
    expect(errors.map((e) => e.error.code)).toEqual(['INVALID_INPUT', 'INVALID_INPUT', 'RESTAURANT_NOT_FOUND', 'CART_EMPTY',
      'ORDER_NOT_FOUND', 'UNKNOWN_TOOL']);
    for (const e of errors) expect(e.error).toMatchObject({ message: expect.any(String), hint: expect.any(String) });
  });

  it('answers GET with 405 and allows browser-based clients', async () => {
    expect((await fetch(http.url)).status).toBe(405);
    const preflight = await fetch(http.url, { method: 'OPTIONS',
      headers: { Origin: 'http://localhost:6274', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'authorization' } });
    expect(preflight.headers.get('access-control-allow-origin')).toBe('*');
  });
});
