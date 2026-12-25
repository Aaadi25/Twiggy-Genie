import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Chat } from '@/components/chat';
import { OrderCard } from '@/components/order';
import type { Cart, ChatMessage, GenieEvent, Order, Preview } from '@/lib/types';

const preview: Preview = {
  confirmation_id: 'c1', expires_at: '', delivery_address: '12, 5th Cross, Koramangala, Bengaluru', over_budget_by: 43,
  needs_extra_confirmation: false, warnings: ['The total of Rs 343 is Rs 43 over the budget of Rs 300.'],
  cart: { restaurant: { id: 'R001', name: 'Chaat Hub 1', is_open: true }, item_count: 1, total: 343, eta_minutes: 36, budget: 300, over_budget: true,
    items: [{ dish_id: 'D0001', name: 'Mysore Masala Dosa', quantity: 1, unit_price: 343, line_total: 343, veg_type: 'veg', jain_friendly: false, allergens: [], spice_level: 4 }] },
};
const order: Order = {
  order_id: 'o1', status: 'PLACED', restaurant: { id: 'R001', name: 'Chaat Hub 1' }, total: 343, delivery_address: '', placed_at: '2026-12-22T07:00:00Z',
  items: [{ dish_id: 'D0001', name: 'Mysore Masala Dosa', unit_price: 343, quantity: 1 }], eta_minutes: 36, minutes_left: 36, can_cancel: true,
  timeline: [{ status: 'PLACED', at: '2026-12-22T07:00:00Z' }], next: { status: 'ACCEPTED', at: '2026-12-22T07:00:06Z' },
};
const stats = { llm_calls: 1, tool_calls: 1, ms: 5, model: 'fake' };
const answer = (message: Partial<ChatMessage>, before: GenieEvent[] = []): GenieEvent[] =>
  [{ type: 'start', conversation_id: 'chat-1' }, ...before, { type: 'done', message: { role: 'assistant', text: '', ...message }, stats }];

let turns: GenieEvent[][];
const EMPTY: Cart = { restaurant: null, items: [], item_count: 0, total: 0, eta_minutes: null, budget: 300, over_budget: false };
let cart: Cart;
let edits: object[];
let sent: { message: string; conversation_id?: string }[];
let stream: { onmessage?: (e: { data: string }) => void; close: () => void };

beforeEach(() => {
  turns = [];
  sent = [];
  cart = EMPTY;
  edits = [];
  sessionStorage.clear();
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal('EventSource', class { close = vi.fn(); constructor() { stream = this as never; } });
  vi.stubGlobal('fetch', vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/profile') return Response.json({ user: { name: 'Asha (veg)', address: 'Koramangala', city: 'Bengaluru' } });
    if (path === '/api/cart') return Response.json(cart);
    if (path === '/api/cart/items') {
      const body = JSON.parse(init!.body as string);
      edits.push(body);
      const [line] = preview.cart.items;
      cart = { ...preview.cart, item_count: body.quantity, total: 343 * body.quantity, items: [{ ...line!, quantity: body.quantity, line_total: 343 * body.quantity }] };
      return Response.json(cart);
    }
    if (path === '/api/suggestions') {
      return Response.json({ meal: 'lunch', dishes: [{ dish_id: 'D1', name: 'Dal Makhani', price: 272, rating: 4.8, cuisine: 'North Indian', restaurant: 'Desi Hub 9' }],
        usual: { restaurant: { id: 'R001', name: 'Chaat Hub 1' }, items: [{ dish_id: 'D0001', name: 'Mysore Masala Dosa', quantity: 2 }], times: 3 } });
    }
    sent.push(JSON.parse(init!.body as string));
    // One event cut in half, as a real network does.
    const bytes = new TextEncoder().encode(turns.shift()!.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''));
    return new Response(new ReadableStream({ start(c) { c.enqueue(bytes.slice(0, 40)); c.enqueue(bytes.slice(40)); c.close(); } }));
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('shows the preview with its warning and trace, and places the order with the button', async () => {
  const user = userEvent.setup();
  const step = { name: 'preview_order', ok: true, summary: 'Total Rs 343, about 36 min. Waiting for your yes', ms: 4 };
  const card = { type: 'preview' as const, data: preview };
  turns = [
    answer({ text: 'One **Mysore Masala Dosa**. Reply yes.', trace: [step], cards: [card] }, [{ type: 'tool_start', name: 'preview_order', args: {} }, { type: 'tool_end', ...step, card }]),
    answer({ text: 'Order placed!', cards: [{ type: 'order', data: order }] }),
  ];
  render(<Chat />);
  await screen.findByText('Hi Asha, what are you craving?');
  await user.type(screen.getByLabelText('Message to Genie'), 'masala dosa{Enter}');
  expect(await screen.findByText(/Rs 43 over the budget/)).toBeTruthy();
  expect(screen.getByText(step.summary)).toBeTruthy();
  await user.click(await screen.findByRole('button', { name: 'Yes, place order' }));
  expect(await screen.findByText('Order placed!')).toBeTruthy();
  expect(sent).toEqual([{ message: 'masala dosa' }, { message: 'yes', conversation_id: 'chat-1' }]);
  expect(screen.queryByRole('button', { name: 'Yes, place order' })).toBeNull(); // an old preview cannot be confirmed again
});

it('shows an error and sends the same message again on retry', async () => {
  const user = userEvent.setup();
  turns = [[{ type: 'error', error: { code: 'LLM_BUSY', message: 'Genie is busy.', hint: 'Wait a minute.' } }], answer({ text: 'Back again.' })];
  render(<Chat />);
  await user.click(screen.getByRole('button', { name: 'Chicken biryani for two' }));
  expect((await screen.findByRole('alert')).textContent).toBe('Genie is busy. Wait a minute.');
  await user.click(screen.getByRole('button', { name: 'Try again' }));
  await screen.findByText('Back again.');
  expect(sent.map((s) => s.message)).toEqual(['Chicken biryani for two', 'Chicken biryani for two']);
});

it('moves the order timeline when the live stream sends a step', async () => {
  render(<OrderCard order={order} />);
  expect(screen.getByRole('button', { name: 'Cancel order' })).toBeTruthy();
  act(() => stream.onmessage!({ data: JSON.stringify({ ...order, status: 'OUT_FOR_DELIVERY', can_cancel: false }) }));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Cancel order' })).toBeNull());
  expect(screen.getByText('Out for delivery').closest('li')!.getAttribute('aria-current')).toBe('step');
  act(() => stream.onmessage!({ data: JSON.stringify({ ...order, status: 'DELIVERED', can_cancel: false }) }));
  await waitFor(() => expect(stream.close).toHaveBeenCalled());
});

it('offers the usual and ideas for the time of day', async () => {
  const user = userEvent.setup();
  turns = [answer({ text: 'Your usual, coming up.' })];
  render(<Chat />);
  expect(await screen.findByText('Dal Makhani')).toBeTruthy();
  await user.click(screen.getByRole('button', { name: /Your usual from Chaat Hub 1/ }));
  await screen.findByText('Your usual, coming up.');
  expect(sent[0]!.message).toBe('My usual from Chaat Hub 1');
});

it('sends what was spoken and reads the answer aloud', async () => {
  const user = userEvent.setup();
  let mic: any;
  const spoken: string[] = [];
  vi.stubGlobal('webkitSpeechRecognition', class { constructor() { mic = this; } start() {} stop() { mic.onend(); } abort() {} });
  vi.stubGlobal('SpeechSynthesisUtterance', class { constructor(readonly text: string) {} });
  vi.stubGlobal('speechSynthesis', { cancel: vi.fn(), speak: (u: { text: string }) => spoken.push(u.text) });
  turns = [answer({ text: '**Dosa** for ₹343.' })];
  render(<Chat />);
  await user.click(await screen.findByRole('button', { name: 'Speak' }));
  const heard = (transcript: string, isFinal: boolean) => act(() => mic.onresult({ results: [Object.assign([{ transcript }], { isFinal })] }));
  heard('masala', false);
  expect((screen.getByLabelText('Message to Genie') as HTMLTextAreaElement).value).toBe('masala');
  heard('masala dosa', true);
  await waitFor(() => expect(spoken).toEqual(['Dosa for 343 rupees.']));
  expect(sent[0]!.message).toBe('masala dosa');
});

it('keeps the cart panel in step with Genie and with edits by hand', async () => {
  const user = userEvent.setup();
  const step = { name: 'preview_order', ok: true, summary: 'Total Rs 343', ms: 4 };
  const card = { type: 'preview' as const, data: preview };
  turns = [
    answer({ text: 'Reply yes.', trace: [step], cards: [card] }, [{ type: 'tool_start', name: 'preview_order', args: {} }, { type: 'tool_end', ...step, card }]),
    answer({ text: 'Here is the new bill.', cards: [card] }),
  ];
  render(<Chat />);
  const panel = within(screen.getByRole('complementary', { name: 'Cart' }));
  expect(panel.getByText(/Your cart is empty/)).toBeTruthy();

  cart = preview.cart; // what the server has once Genie added the dish
  await user.type(screen.getByLabelText('Message to Genie'), 'masala dosa{Enter}');
  expect(await panel.findByText('Mysore Masala Dosa')).toBeTruthy();
  expect(panel.getByText(/₹43 over your usual budget/)).toBeTruthy();
  expect(await screen.findByRole('button', { name: 'Yes, place order' })).toBeTruthy();

  await user.click(panel.getByRole('button', { name: 'One more Mysore Masala Dosa' }));
  expect(await panel.findByLabelText('Quantity 2')).toBeTruthy();
  expect(edits).toEqual([{ dish_id: 'D0001', quantity: 2, mode: 'set' }]);
  // The bill in the chat still says one dosa, so it can no longer be confirmed.
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Yes, place order' })).toBeNull());

  await user.click(panel.getByRole('button', { name: 'Review bill' }));
  expect(await screen.findByRole('button', { name: 'Yes, place order' })).toBeTruthy();
  expect(sent.at(-1)!.message).toBe('Show me the bill for my cart');
});
