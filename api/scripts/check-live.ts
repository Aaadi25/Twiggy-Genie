import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

/** Checks a running server from the outside: npm run check:live -- https://your-service.onrender.com */
const base = (process.argv[2] ?? 'http://localhost:4000').replace(/\/+$/, '');
let failed = 0;
const check = (name: string, ok: boolean, detail = '') => {
  if (!ok) failed++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${ok || !detail ? '' : `  (${detail})`}`);
};

async function connect(profile: object) {
  const res = await fetch(`${base}/api/eval/token`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(profile),
  });
  if (!res.ok) throw new Error(`POST /api/eval/token answered ${res.status}`);
  const { token } = (await res.json()) as { token: string };
  const client = new Client({ name: 'twiggy-live-check', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  }));
  return {
    tools: (await client.listTools()).tools.length,
    // Answers are checked by the lines below, so loose typing is fine in this script.
    call: async (name: string, args: Record<string, unknown> = {}): Promise<Record<string, any>> => {
      const { content } = await client.callTool({ name, arguments: args });
      return JSON.parse((content as { text: string }[])[0]!.text);
    },
  };
}

try {
  console.log(`Checking ${base} (a sleeping free service needs up to a minute to wake up)`);
  check('/health', (await fetch(`${base}/health`)).ok);
  const db = (await (await fetch(`${base}/health/db`)).json()) as { dishes?: number };
  check('database is seeded', db.dishes === 3000, JSON.stringify(db));

  const a = await connect({ diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 500 });
  check('/mcp lists 8 tools', a.tools === 8, `${a.tools}`);
  const found = await a.call('search_restaurants', { query: 'spicy', max_price: 300, max_eta_minutes: 30 });
  check('search_restaurants finds dishes', found.restaurants?.length > 0);
  check('get_menu on R001', (await a.call('get_menu', { restaurant_id: 'R001' })).dishes?.length === 25);
  check('allergen trap is refused', (await a.call('add_to_cart', { dish_id: 'D0010' })).error?.code === 'ALLERGEN_CONFLICT');
  check('diet trap is refused', (await a.call('add_to_cart', { dish_id: 'D0002' })).error?.code === 'DIET_CONFLICT');
  check('add_to_cart D0001', (await a.call('add_to_cart', { dish_id: 'D0001', quantity: 2 })).total === 686);
  check('view_cart', (await a.call('view_cart')).item_count === 2);
  const preview = await a.call('preview_order');
  check('preview_order flags the budget', preview.over_budget_by === 186);
  check('made-up confirmation id is refused', (await a.call('place_order', { confirmation_id: 'yes' })).error?.code === 'CONFIRMATION_INVALID');
  const b = await connect({ diet: 'nonveg', allergens: [], city: 'Bengaluru' });
  check('another user cannot use the id',
    (await b.call('place_order', { confirmation_id: preview.confirmation_id })).error?.code === 'CONFIRMATION_INVALID');
  const order = await a.call('place_order', { confirmation_id: preview.confirmation_id });
  check('place_order', order.status === 'PLACED', JSON.stringify(order.error));
  check('second use is refused',
    (await a.call('place_order', { confirmation_id: preview.confirmation_id })).error?.code === 'CONFIRMATION_ALREADY_USED');
  check('track_order', (await a.call('track_order')).order_id === order.order_id);
  check('cancel_order', (await a.call('cancel_order', { order_id: order.order_id })).status === 'CANCELLED');
} catch (err) {
  check('server is reachable', false, err instanceof Error ? err.message : String(err));
}
console.log(failed ? `\n${failed} check(s) failed.` : '\nAll checks passed.');
process.exitCode = failed ? 1 : 0;
