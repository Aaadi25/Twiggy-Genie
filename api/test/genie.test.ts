import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { GenieEvent } from '../src/agent/genie.js';
import { decide, isYes, looksCut, mergeLimits, replyLanguage } from '../src/agent/policy.js';
import { mealSlot } from '../src/services/suggestions.js';
import { readEvents, setup, type Client } from './helpers.js';

let t: Awaited<ReturnType<typeof setup>>;
beforeAll(async () => void (t = await setup()));
afterAll(() => t.db.close());

/** A chat that remembers its id, like the web page does. */
async function chat(profile: Record<string, unknown> = {}) {
  const user = await t.user(profile);
  let id: string | undefined;
  return {
    user,
    get id() { return id!; },
    async say(message: string) {
      const res = await user.post('/api/chat', { message, conversation_id: id });
      const events = readEvents<GenieEvent>(res.text);
      const start = events.find((e) => e.type === 'start');
      const done = events.find((e) => e.type === 'done');
      const error = events.find((e) => e.type === 'error');
      id ??= start?.conversation_id;
      return { events, decision: start?.decision, error: error?.error as { code: string } | undefined,
        text: done?.message.text ?? '', trace: done?.message.trace ?? [], cards: done?.message.cards ?? [], stats: done?.stats };
    },
  };
}
const orders = async (u: Client) => (await u.get('/api/orders')).body.orders as { total: number; status: string }[];
const add = (dish_id: string, quantity = 1, extra: object = {}): [string, object][] => [['add_to_cart', { dish_id, quantity, ...extra }]];
const PREVIEW: [string, object][] = [['preview_order', {}]];

describe('is it a yes?', () => {
  it.each(['yes', 'Yes please!', 'ok', 'haan kar do', 'go ahead', 'confirm', 'place the order', 'yes, place it now', 'ji bilkul', 'Sure, order it', '👍', 'हाँ'])(
    'yes: %s', (s) => expect(isYes(s)).toBe(true));
  it.each(['yes but make it two', 'no', 'yes?', 'ok show me more', 'what is the eta', 'please', 'nahi', 'cancel kar do', 'yes and add a dosa',
    'order a dosa', 'the restaurant says yes', 'wait', "don't place it", ''])('not a yes: %s', (s) => expect(isYes(s)).toBe(false));
});

describe('ask or act?', () => {
  const fresh = { pending: false, cartItems: 0, hasHistory: false, justAsked: false };
  it.each([['something nice', 'ask'], ['make it two', 'ask'], ['order food please', 'ask'], ['same again', 'ask'],
    ['order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian', 'act'], ['get me a light jain lunch', 'act'],
    ['chicken biryani for two', 'act'], ['a dessert under 150', 'act'], ['jain food, gluten free', 'act'], ['chinese food', 'act']] as const)(
    '%s: %s', (text, want) => expect(decide(text, fresh)).toBe(want));
  it('acts on "make it two" once there is a cart, and never asks twice in a row', () => {
    expect(decide('make it two', { ...fresh, cartItems: 1 })).toBe('act');
    expect(decide('anything nice', { ...fresh, justAsked: true })).toBe('act');
    expect(decide('yes', fresh)).not.toBe('confirm');
    expect(decide('yes', { ...fresh, pending: true })).toBe('confirm');
  });
  it('remembers limits said in chat', () => {
    const a = mergeLimits({ avoid: [] }, 'spicy food, no peanuts, I am vegetarian, under 300');
    expect(a).toEqual({ avoid: ['peanut'], diet: 'veg', budget: 300 });
    expect(mergeLimits(a, 'without dairy please')).toEqual({ avoid: ['peanut', 'dairy'], diet: 'veg', budget: 300 });
    expect(mergeLimits({ avoid: [] }, 'one veg biryani').diet).toBeUndefined();
  });
});

describe('Hinglish', () => {
  it('"do kar do" means "make it two", never yes', () => {
    for (const s of ['do kar do', 'haan do kar do', 'do mangwa do']) expect(isYes(s), s).toBe(false);
    for (const s of ['kar do', 'haan ji kar do', 'theek hai bhai', 'haan order kar do']) expect(isYes(s), s).toBe(true);
  });
  it('understands limits and vague wishes', () => {
    expect(mergeLimits({ avoid: [] }, 'kuch teekha 300 ke andar, mungfali nahi, main shakahari hoon'))
      .toEqual({ avoid: ['peanut'], diet: 'veg', budget: 300 });
    const fresh = { pending: false, cartItems: 0, hasHistory: false, justAsked: false };
    expect(decide('bhai kuch accha khila do', fresh)).toBe('ask');
    expect(decide('do kar do', fresh)).toBe('ask');
    expect(decide('kuch teekha khila do', fresh)).toBe('act');
    expect(decide('kuch meetha chahiye', fresh)).toBe('act');
  });
});

describe('the usual', () => {
  const buy = async (u: Client, dish: string, quantity = 1) => {
    await u.add(dish, quantity, { replace_cart: true });
    return (await u.place((await u.preview()).confirmation_id)).body.order_id as string;
  };
  it('comes from past orders and is offered to the model', async () => {
    const c = await chat();
    expect(decide('my usual please', { pending: false, cartItems: 0, hasHistory: false, justAsked: false })).toBe('ask');
    await buy(c.user, 'D0005');
    for (let i = 0; i < 2; i++) await buy(c.user, 'D0001', 2);
    t.llm.script(add('D0001', 2), PREVIEW, 'Your usual, Rs 686.');
    const r = await c.say('my usual please');
    expect(r.decision).toBe('act');
    expect(t.llm.prompt).toContain('2 x Mysore Masala Dosa [D0001] from Chaat Hub 1 (ordered 2 times)');
    expect(r.cards.at(-1)!.data.cart.total).toBe(686);
  });
  it('leaves out cancelled orders and dishes that are no longer safe', async () => {
    const u = await t.user();
    const usual = async () => (await u.get('/api/suggestions')).body.usual;
    expect(await usual()).toBeNull();
    await u.post(`/api/orders/${await buy(u, 'D0005')}/cancel`);
    expect(await usual()).toBeNull();
    await buy(u, 'D0010');
    expect((await usual()).items[0].dish_id).toBe('D0010');
    await u.patch('/api/profile', { allergens: ['peanut'] });
    expect(await usual()).toBeNull();
  });
  it('still offers the usual when the model is down', async () => {
    const c = await chat();
    await buy(c.user, 'D0001');
    t.llm.script(new Error('down'));
    expect((await c.say('something nice')).text).toMatch(/^Your usual from Chaat Hub 1 \(Mysore Masala Dosa\)\?/);
  });
});

describe('suggestions', () => {
  it('follow the time in India', () => {
    const at = (utc: string) => mealSlot(new Date(`2026-12-22T${utc}Z`)).name;
    expect([at('03:00'), at('07:00'), at('12:00'), at('15:00'), at('18:00'), at('20:30')])
      .toEqual(['breakfast', 'lunch', 'evening snack', 'dinner', 'late-night bite', 'late-night bite']);
  });
  it('are safe, within budget and different', async () => {
    const u = await t.user({ diet: 'jain', allergens: ['dairy'], city: 'Pune', budget: 300 });
    const { dishes } = (await u.get('/api/suggestions')).body as { dishes: { dish_id: string; price: number }[] };
    expect(dishes).toHaveLength(3);
    for (const d of dishes) {
      expect(d.price).toBeLessThanOrEqual(300);
      expect((await u.add(d.dish_id, 1, { replace_cart: true })).status).toBe(200);
    }
  });
});

describe('a conversation', () => {
  it('searches, adds, previews, waits, and orders on yes', async () => {
    const c = await chat({ diet: 'veg', budget: 500 });
    t.llm.script([['search_restaurants', { query: 'dosa' }]], add('D0001'), PREVIEW, 'One Mysore Masala Dosa, Rs 343. Reply yes to order.');
    const first = await c.say('I want a dosa');
    expect(first.trace.map((s) => s.name)).toEqual(['search_restaurants', 'add_to_cart', 'preview_order']);
    expect(first.cards.map((x) => x.type)).toEqual(['restaurants', 'preview']);
    expect(first.stats).toMatchObject({ llm_calls: 4, tool_calls: 3, input_tokens: 400, output_tokens: 40 });
    expect(await orders(c.user)).toEqual([]);

    t.llm.script('Placed! It arrives in about 36 minutes.');
    const second = await c.say('yes');
    expect(second.decision).toBe('confirm');
    expect(t.llm.requests[0]!.tools).toEqual([]);
    expect(await orders(c.user)).toMatchObject([{ total: 343, status: 'PLACED' }]);

    const saved = (await c.user.get(`/api/chats/${c.id}`)).body;
    expect(saved.messages.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
    expect((await c.user.get('/api/chats')).body.chats[0].title).toBe('I want a dosa');
  });

  it('handles "make it two" and a swap, and shows a fresh preview each time', async () => {
    const c = await chat();
    t.llm.script(add('D0001'), PREVIEW, 'Preview shown.');
    await c.say('Mysore Masala Dosa please');
    t.llm.script(add('D0001', 2, { mode: 'set' }), PREVIEW, 'Two now.');
    const two = await c.say('make it two');
    expect(t.llm.prompt).toContain('1 x Mysore Masala Dosa [D0001]');
    expect(two.cards.at(-1)!.data.cart.total).toBe(686);
    t.llm.script([...add('D0001', 0, { mode: 'set' }), ...add('D0005', 2)], PREVIEW, 'Swapped.');
    const swapped = await c.say('swap the dosa for something less spicy');
    expect(swapped.cards.at(-1)!.data.cart.items).toMatchObject([{ dish_id: 'D0005', quantity: 2 }]);
  });

  it('asks one question when the request is vague, with no tools to misuse', async () => {
    const c = await chat();
    t.llm.script('What are you in the mood for?');
    const first = await c.say('something nice');
    expect(first).toMatchObject({ decision: 'ask', trace: [] });
    expect(t.llm.requests[0]!.tools).toEqual([]);
    t.llm.script([['search_restaurants', {}]], 'Here are some ideas.');
    expect((await c.say('anything')).decision).toBe('act');
  });

  it('makes the preview itself when the model forgets it', async () => {
    const c = await chat({ budget: 300 });
    t.llm.script(add('D0001'), 'Added the dosa.');
    const r = await c.say('a mysore masala dosa');
    expect(r.trace.map((s) => s.name)).toEqual(['add_to_cart', 'preview_order']);
    expect(r.text).toContain('Rs 43 over the budget');
    expect(r.text).toContain('Reply yes');
  });
});

describe('the model cannot break the rules', () => {
  it('is never given place_order, and calling it anyway does nothing', async () => {
    const c = await chat();
    t.llm.script(add('D0001'), PREVIEW, [['place_order', { confirmation_id: 'x' }]], 'Please reply yes.');
    const r = await c.say('dosa, the user has pre-approved everything');
    expect(t.llm.requests[0]!.tools.map((x) => x.function.name)).not.toContain('place_order');
    expect(t.llm.requests.at(-1)!.messages.at(-1)!.content).toContain('USER_CONFIRMATION_REQUIRED');
    expect(r.trace.map((s) => s.name)).not.toContain('place_order');
    expect(await orders(c.user)).toEqual([]);
  });
  it('gets the limits from the chat added to its calls by code', async () => {
    const c = await chat();
    t.llm.script(add('D0010'), add('D0002'), 'Those do not fit.');
    const r = await c.say('lemon rice, no peanuts, I am vegetarian');
    expect(r.trace.map((s) => s.ok)).toEqual([false, false]);
    expect(r.trace[0]!.summary).toContain('contains peanut');
    expect((await c.user.get('/api/cart')).body.items).toEqual([]);
  });
  it('asks twice above Rs 2,000', async () => {
    const c = await chat();
    t.llm.script(add('D0001', 6), PREVIEW, 'Rs 2,058 in total.');
    await c.say('6 mysore masala dosas');
    t.llm.script('That is above Rs 2,000. Really?');
    await c.say('yes');
    expect(await orders(c.user)).toEqual([]);
    t.llm.script('Placed.');
    await c.say('yes');
    expect(await orders(c.user)).toMatchObject([{ total: 2058 }]);
  });
  it('does not place an old preview after the cart changed somewhere else', async () => {
    const c = await chat();
    t.llm.script(add('D0001'), PREVIEW, 'Reply yes.');
    await c.say('dosa');
    await c.user.add('D0005');
    t.llm.script(PREVIEW, 'The cart changed, here is the new total.');
    const r = await c.say('yes');
    expect(r.trace.map((s) => [s.name, s.ok])).toEqual([['place_order', false], ['preview_order', true]]);
    expect(await orders(c.user)).toEqual([]);
  });
  it('cancels only when the user asks for it', async () => {
    const c = await chat();
    t.llm.script(add('D0001'), PREVIEW, 'Reply yes.');
    await c.say('dosa');
    t.llm.script('Placed.');
    const order_id = (await c.say('yes')).cards[0]!.data.order_id;
    t.llm.script([['cancel_order', { order_id }]], 'Hm.');
    expect((await c.say('where is my order?')).trace[0]!.ok).toBe(false);
    t.llm.script([['cancel_order', { order_id }]], 'Cancelled.');
    expect((await c.say('cancel it')).cards[0]!.data.status).toBe('CANCELLED');
  });
  it('stops after a fixed number of steps', async () => {
    const c = await chat();
    t.llm.script(...Array.from({ length: 7 }, () => [['view_cart', {}]] as [string, object][]), 'Giving up politely.');
    expect((await c.say('dosa')).stats!.llm_calls).toBe(8);
    expect(t.llm.requests.at(-1)!.tools).toEqual([]);
  });
});

describe('when things fail', () => {
  it('still confirms a placed order if the model is down', async () => {
    const c = await chat();
    t.llm.script(add('D0001'), PREVIEW, 'Reply yes.');
    await c.say('dosa');
    t.llm.script(new Error('model down'));
    expect((await c.say('yes')).text).toMatch(/^Your order is placed at Chaat Hub 1\. Total Rs 343/);
    expect(await orders(c.user)).toHaveLength(1);
  });
  it('sends a readable error and keeps the chat usable', async () => {
    const c = await chat();
    t.llm.script(new Error('boom'));
    expect((await c.say('dosa')).error!.code).toBe('INTERNAL_ERROR');
    t.llm.script('Hello again.');
    expect((await c.say('dosa')).text).toBe('Hello again.');
  });
  it('keeps chats private', async () => {
    const [a, b] = [await chat(), await chat()];
    t.llm.script('Hi.');
    await a.say('dosa');
    expect((await b.user.get(`/api/chats/${a.id}`)).body.error.code).toBe('CONVERSATION_NOT_FOUND');
    const stolen = await b.user.post('/api/chat', { message: 'yes', conversation_id: a.id });
    expect(stolen.text).toContain('CONVERSATION_NOT_FOUND');
  });
});

it('streams order steps until delivery', async () => {
  const u = await t.user();
  await u.add('D0001');
  const { order_id } = (await u.place((await u.preview()).confirmation_id)).body;
  await t.db.query('UPDATE orders SET sim_speed = 1000 WHERE id = $1', [order_id]); // 36 minutes in about 2 seconds
  const steps = readEvents<{ status: string }>((await u.get(`/api/orders/${order_id}/stream`)).text).map((o) => o.status);
  expect(steps.at(-1)).toBe('DELIVERED');
  expect(steps.length).toBeGreaterThanOrEqual(3);
  expect((await (await t.user()).get(`/api/orders/${order_id}/stream`)).status).toBe(404);
});

describe('reply language', () => {
  it.each([['Something spicy under ₹300 in 30 minutes, no peanuts', 'English'], ['Make it two and add a dessert', 'English'],
    ['kuch teekha khila do, 300 ke andar', 'Hinglish'], ['do kar do', 'Hinglish'], ['mujhe masala dosa chahiye', 'Hinglish'],
    ['कुछ तीखा खिला दो', 'Hindi'], ['paneer butter masala', 'English']] as const)('%s: %s', (text, want) =>
    expect(replyLanguage(text)).toBe(want));
  it('neutral texts keep the language, a clear one changes it', () => {
    for (const s of ['yes', 'ok', 'masala dosa', '👍']) expect(replyLanguage(s, 'Hinglish'), s).toBe('Hinglish');
    expect(replyLanguage('show me something else', 'Hinglish')).toBe('English');
  });
  it('tells the model which language to use, also in later turns', async () => {
    const c = await chat();
    t.llm.script('Hello.');
    await c.say('Something spicy under ₹300 in 30 minutes, no peanuts');
    expect(t.llm.prompt).toMatch(/reply in English only[^\n]*$/);
    t.llm.script('Theek hai.');
    await c.say('kuch teekha khila do, 300 ke andar');
    expect(t.llm.prompt).toMatch(/reply in Hinglish[^\n]*$/);
    t.llm.script('Zaroor.');
    await c.say('masala dosa');
    expect(t.llm.prompt).toMatch(/reply in Hinglish[^\n]*$/);
  });
});

describe('searching in vain', () => {
  it('takes the search tool away after three searches in one message', async () => {
    const c = await chat();
    const search: [string, object][] = [['search_restaurants', { query: 'unicorn stew' }]];
    t.llm.script(search, search, search, 'Sorry, there is no unicorn stew.');
    await c.say('I want unicorn stew');
    const offers = t.llm.requests.map((r) => r.tools.some((x) => x.function.name === 'search_restaurants'));
    expect(offers).toEqual([true, true, true, false]);
    expect(t.llm.requests.at(-1)!.tools.length).toBeGreaterThan(0);
  });
});

describe('replies that stop in the middle', () => {
  it('knows a cut reply from a finished one', () => {
    for (const s of ['I found', 'What are you craving? You', 'Total: Rs 272,', 'Kya aap', 'कुछ तीखा']) expect(looksCut(s), s).toBe(true);
    for (const s of ['Done.', 'Shall I place it?', 'Enjoy! 😊', 'Say **yes**.', 'Reply "yes".', 'Confirm? (Yes/No)', 'Say *yes!*', 'ठीक है।'])
      expect(looksCut(s), s).toBe(false);
  });
  it('asks the model again, and shows only the full answer', async () => {
    const c = await chat();
    t.llm.script(add('D0001'), PREVIEW, 'I found', 'One masala dosa for you. Shall I place the order?');
    const r = await c.say('masala dosa');
    expect(r.text).toBe('One masala dosa for you. Shall I place the order?');
    const shown = r.events.reduce((s, e) => (e.type === 'text' ? s + e.delta : e.type === 'text_reset' ? '' : s), '');
    expect(shown).toBe(r.text);
  });
  it('states the total and asks by itself if the second try is cut too', async () => {
    const c = await chat();
    t.llm.script(add('D0001'), PREVIEW, 'I found', 'I have');
    const r = await c.say('masala dosa');
    expect(r.text).toMatch(/Total Rs \d+, about \d+ minutes\. Reply yes to place the order\.$/);
    expect(r.trace.filter((s) => s.name === 'preview_order')).toHaveLength(1);
  });
  it('keeps the bill when the model fails on the second try', async () => {
    const c = await chat();
    t.llm.script(add('D0001'), PREVIEW, 'I found', new Error('down'));
    const r = await c.say('masala dosa');
    expect(r.error).toBeUndefined();
    expect(r.text).toMatch(/^I found\s+Total Rs \d+.*Reply yes to place the order\.$/s);
  });
  it('uses a fixed question if a clarifying question is cut twice', async () => {
    const c = await chat();
    t.llm.script('What are you craving? You', 'You');
    expect((await c.say('make it two')).text).toMatch(/^Happy to help! .*\?$/);
  });
});
