'use client';
import { Bike, Check, ChefHat, CircleCheck, Clock, House, MapPin, ReceiptText, ShoppingBag, TriangleAlert, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import type { Order, Preview, Status } from '@/lib/types';
import { VegMark } from './food';
import { Button, cx, ErrorNote, Panel, rupees, Tag } from './ui';

export function PreviewCard({ preview, active, onYes, onChange }: {
  preview: Preview; active: boolean; onYes: () => void; onChange: () => void;
}) {
  const { cart } = preview;
  return (
    <Panel className="max-w-md">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-semibold"><ReceiptText className="size-4 text-brand-600" />{cart.restaurant?.name}</h3>
        <Tag tone="blue" icon={Clock}>{cart.eta_minutes} min</Tag>
      </div>
      <ul className="divide-y divide-navy-900/5">
        {cart.items.map((i) => (
          <li key={i.dish_id} className="flex items-center gap-2.5 py-2 text-sm">
            <VegMark type={i.veg_type} />
            <span className="flex-1">{i.name}</span>
            <span className="text-navy-800/70 tabular-nums">{i.quantity} × {rupees(i.unit_price)}</span>
            <span className="w-16 text-right font-medium tabular-nums">{rupees(i.line_total)}</span>
          </li>
        ))}
      </ul>
      <p className="mt-1 flex justify-between border-t border-dashed border-navy-900/20 pt-3 font-bold"><span>Total</span><span>{rupees(cart.total)}</span></p>
      <p className="mt-2 flex items-start gap-1.5 text-xs text-navy-800/75"><MapPin className="mt-px size-3.5 shrink-0" />{preview.delivery_address}</p>
      {preview.warnings.map((w) => (
        <p key={w} className="mt-2 flex items-start gap-1.5 rounded-lg bg-amber-50 px-2.5 py-2 text-xs text-amber-900 ring-1 ring-amber-200">
          <TriangleAlert className="mt-px size-3.5 shrink-0" />{w}
        </p>
      ))}
      {active && (
        <div className="mt-4 flex gap-2">
          <Button icon={Check} className="flex-1" onClick={onYes}>Yes, place order</Button>
          <Button kind="plain" onClick={onChange}>Change</Button>
        </div>
      )}
    </Panel>
  );
}

const STEPS: { status: Status; text: string; icon: typeof Bike; colour: string }[] = [
  { status: 'PLACED', text: 'Order placed', icon: ShoppingBag, colour: 'bg-sky-600' },
  { status: 'ACCEPTED', text: 'Accepted by the restaurant', icon: CircleCheck, colour: 'bg-violet-600' },
  { status: 'PREPARING', text: 'Being prepared', icon: ChefHat, colour: 'bg-amber-600' },
  { status: 'OUT_FOR_DELIVERY', text: 'Out for delivery', icon: Bike, colour: 'bg-brand-500' },
  { status: 'DELIVERED', text: 'Delivered', icon: House, colour: 'bg-emerald-600' },
];
const time = (iso: string) => new Date(iso).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', second: '2-digit' });

/** Follows the order over a live stream until it is finished. */
function useLiveOrder(first: Order) {
  const [order, setOrder] = useState(first);
  const id = first.order_id;
  const finished = order.status === 'DELIVERED' || order.status === 'CANCELLED';
  useEffect(() => {
    if (finished) return;
    const source = new EventSource(`/api/orders/${id}/stream`);
    source.onmessage = (e) => setOrder(JSON.parse(e.data as string) as Order);
    return () => source.close();
  }, [id, finished]);
  return [order, setOrder] as const;
}

export function OrderCard({ order: first }: { order: Order }) {
  const [order, setOrder] = useLiveOrder(first);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const cancelled = order.status === 'CANCELLED';
  const at = (s: Status) => order.timeline.find((t) => t.status === s)?.at;
  const cancel = async () => {
    setBusy(true);
    setError('');
    try {
      setOrder(await api<Order>(`/api/orders/${order.order_id}/cancel`, { method: 'POST', body: {} }));
    } catch (err) {
      setError((err as Error).message);
    }
    setBusy(false);
  };
  return (
    <Panel className="max-w-md">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="font-semibold">{order.restaurant.name}</h3>
          <p className="text-xs text-navy-800/70">{order.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')}</p>
        </div>
        <span className="font-bold tabular-nums">{rupees(order.total)}</span>
      </div>
      <ol className="mt-4" aria-live="polite">
        {STEPS.filter((s) => !cancelled || at(s.status)).map(({ status, text, icon: Icon, colour }, i, all) => {
          const done = at(status);
          return (
            <li key={status} className="flex gap-3" aria-current={order.status === status ? 'step' : undefined}>
              <span className="flex flex-col items-center">
                <span className={cx('grid size-7 place-items-center rounded-full transition-colors', done ? `${colour} text-white` : 'bg-navy-900/10 text-navy-800/60')}><Icon className="size-3.5" /></span>
                {(i < all.length - 1 || cancelled) && <span className={cx('h-5 w-0.5', all[i + 1] && at(all[i + 1]!.status) ? colour : 'bg-navy-900/10')} />}
              </span>
              <span className={cx('flex flex-1 justify-between pt-1 text-sm', done ? 'font-medium' : 'text-navy-800/65')}>
                {text}<span className="text-xs font-normal text-navy-800/70 tabular-nums">{done && time(done)}</span>
              </span>
            </li>
          );
        })}
        {cancelled && (
          <li className="flex items-center gap-3 text-sm font-medium text-red-700">
            <span className="grid size-7 place-items-center rounded-full bg-red-600 text-white"><X className="size-3.5" /></span>Cancelled
          </li>
        )}
      </ol>
      {error && <div className="mt-3"><ErrorNote>{error}</ErrorNote></div>}
      {order.can_cancel && <Button kind="danger" busy={busy} onClick={cancel} className="mt-3 w-full">Cancel order</Button>}
    </Panel>
  );
}
