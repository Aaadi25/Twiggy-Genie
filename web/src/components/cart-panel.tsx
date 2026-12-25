'use client';
import { ChevronDown, Clock, Minus, Plus, ReceiptText, ShoppingCart, Trash2, TriangleAlert } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import type { Cart } from '@/lib/types';
import { VegMark } from './food';
import { Button, cx, ErrorNote, rupees, Tag } from './ui';

/**
 * The real cart from the server. The chat reloads it after every cart tool call. It also reloads when
 * the user comes back to the tab, because Claude or Cursor can change the same cart.
 */
export function useCart(onEdit: () => void) {
  const [cart, setCart] = useState<Cart>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const latest = useRef(0);

  const run = useCallback(async (request: () => Promise<Cart>) => {
    const turn = ++latest.current;
    try {
      const next = await request();
      if (turn !== latest.current) return; // a newer answer is on its way
      setCart(next);
      setError('');
    } catch (err) {
      if (turn === latest.current) setError((err as Error).message);
    }
  }, []);
  const refresh = useCallback(() => run(() => api<Cart>('/api/cart')), [run]);

  useEffect(() => {
    void refresh();
    const onFocus = () => void refresh();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refresh]);

  const edit = async (request: () => Promise<Cart>) => {
    setSaving(true);
    await run(request);
    setSaving(false);
    onEdit();
  };
  return {
    cart, error, saving, refresh,
    setQuantity: (dish_id: string, quantity: number) =>
      edit(() => api<Cart>('/api/cart/items', { body: { dish_id, quantity, mode: 'set' } })),
    clear: () => edit(() => api<Cart>('/api/cart', { method: 'DELETE' })),
  };
}
type CartState = ReturnType<typeof useCart>;

const StepButton = ({ label, icon: Icon, ...rest }: { label: string; icon: typeof Plus; disabled: boolean; onClick: () => void }) => (
  <button type="button" {...rest} aria-label={label} title={label}
    className="grid size-8 place-items-center rounded-lg text-navy-800 ring-1 ring-navy-900/15 transition-colors hover:bg-brand-50 disabled:opacity-40">
    <Icon className="size-3.5" />
  </button>
);

function CartBody({ state, busy, onReview }: { state: CartState; busy: boolean; onReview: () => void }) {
  const { cart, error, saving } = state;
  const locked = busy || saving;
  if (!cart?.items.length) {
    return (
      <>
        {error && <ErrorNote>{error}</ErrorNote>}
        <p className="py-6 text-center text-sm text-navy-800/75">Your cart is empty. Dishes show up here as Genie adds them.</p>
      </>
    );
  }
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <h3 className="min-w-0 truncate text-sm font-semibold">{cart.restaurant?.name}</h3>
        <Tag tone="blue" icon={Clock}>{cart.eta_minutes} min</Tag>
      </div>
      <ul className="mt-1 divide-y divide-navy-900/5">
        {cart.items.map((i) => (
          <li key={i.dish_id} className="py-3 text-sm">
            <div className="flex items-start gap-2">
              <span className="mt-0.5"><VegMark type={i.veg_type} /></span>
              <span className="flex-1 font-medium">{i.name}</span>
              <span className="font-semibold tabular-nums">{rupees(i.line_total)}</span>
            </div>
            <div className="mt-2 flex items-center gap-2 pl-6">
              <StepButton label={i.quantity === 1 ? `Remove ${i.name}` : `One less ${i.name}`} icon={i.quantity === 1 ? Trash2 : Minus}
                disabled={locked} onClick={() => void state.setQuantity(i.dish_id, i.quantity - 1)} />
              <span className="w-6 text-center font-semibold tabular-nums" aria-label={`Quantity ${i.quantity}`}>{i.quantity}</span>
              <StepButton label={`One more ${i.name}`} icon={Plus} disabled={locked || i.quantity >= 50}
                onClick={() => void state.setQuantity(i.dish_id, i.quantity + 1)} />
              <span className="ml-auto text-xs text-navy-800/75 tabular-nums">{rupees(i.unit_price)} each</span>
            </div>
          </li>
        ))}
      </ul>
      <p className="flex justify-between border-t border-dashed border-navy-900/20 pt-3 font-bold" aria-live="polite">
        <span>Total</span><span className="tabular-nums">{rupees(cart.total)}</span>
      </p>
      {cart.over_budget && cart.budget !== null && (
        <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-amber-50 px-2.5 py-2 text-xs text-amber-900 ring-1 ring-amber-200">
          <TriangleAlert className="mt-px size-3.5 shrink-0" />{rupees(cart.total - cart.budget)} over your usual budget of {rupees(cart.budget)}
        </p>
      )}
      {error && <div className="mt-2"><ErrorNote>{error}</ErrorNote></div>}
      <Button icon={ReceiptText} className="mt-4 w-full" disabled={locked} onClick={onReview}>Review bill</Button>
      <button type="button" disabled={locked} onClick={() => void state.clear()}
        className="mt-2 min-h-9 w-full text-xs font-medium text-navy-800/75 underline underline-offset-4 disabled:opacity-50">Empty cart</button>
    </>
  );
}

interface PanelProps { state: CartState; busy: boolean; onReview: () => void }

/** Wide screens: always visible beside the chat. */
export function CartPanel(props: PanelProps) {
  const count = props.state.cart?.item_count ?? 0;
  return (
    <aside aria-label="Cart" className="sticky top-0 hidden h-dvh w-80 shrink-0 overflow-y-auto border-l border-navy-900/10 bg-[#fffdfb] p-5 xl:block">
      <h2 className="mb-4 flex items-center gap-2 text-lg font-bold">
        <ShoppingCart className="size-5 text-brand-600" />Your cart
        {count > 0 && <span className="ml-auto rounded-full bg-brand-600 px-2.5 py-0.5 text-xs font-semibold text-white tabular-nums">{count}</span>}
      </h2>
      <CartBody {...props} />
    </aside>
  );
}

/** Small screens: a bar above the message box that opens into the same cart. */
export function CartBar(props: PanelProps) {
  const [open, setOpen] = useState(false);
  const { cart } = props.state;
  if (!cart?.items.length) return null;
  return (
    <div className="mb-2 rounded-2xl bg-[#fffdfb] shadow-soft ring-1 ring-navy-900/10 xl:hidden">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-11 w-full items-center gap-2 px-4 text-sm font-semibold">
        <ShoppingCart className="size-4 text-brand-600" />{cart.item_count} in cart
        <span className="ml-auto tabular-nums">{rupees(cart.total)}</span>
        <ChevronDown className={cx('size-4 transition-transform', !open && 'rotate-180')} />
      </button>
      {open && <div className="max-h-[45dvh] overflow-y-auto border-t border-navy-900/5 p-4">
        <CartBody {...props} onReview={() => { setOpen(false); props.onReview(); }} />
      </div>}
    </div>
  );
}
